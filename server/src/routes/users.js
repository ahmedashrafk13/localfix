import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/security.js';
import { imageUpload, removeUpload, saveImage } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import {
  Conversation,
  Dispute,
  Message,
  Notification,
  Offer,
  Payment,
  Payout,
  PushSubscription,
  Report,
  Review,
  ServiceRequest,
  Session,
  Transaction,
  User,
  Wallet,
} from '../models/index.js';
import { formatPKR, refreshOfferStats } from '../services/marketplace.js';
import { refundOnCancel } from '../services/payments.js';
import { getBalance } from '../services/wallet.js';
import { notify } from '../services/notify.js';
import { disconnectUser } from '../socket/index.js';
import { badRequest, conflict } from '../utils/http.js';
import { selfUser } from '../utils/serialize.js';
import { clearSessionCookie } from '../utils/tokens.js';

const router = Router();
router.use(requireAuth);

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9\s-]{10,16}$/, 'Enter a valid phone number.')
    .optional(),
  city: z.string().trim().min(2).max(60).optional(),
  area: z.string().trim().max(60).optional(),
});

router.patch('/me', validate(profileSchema), async (req, res) => {
  // A new number has to be verified again.
  if (req.body.phone !== undefined && req.body.phone !== req.user.phone) req.user.phoneVerifiedAt = null;
  Object.assign(req.user, req.body);
  await req.user.save();
  res.json({ user: selfUser(req.user) });
});

router.post('/me/avatar', imageUpload.single('avatar'), async (req, res) => {
  if (!req.file) throw badRequest('Choose an image to upload.');
  const url = await saveImage(req.file, 'avatars', { maxWidth: 400, square: true });
  const previous = req.user.avatar;
  req.user.avatar = url;
  await req.user.save();
  await removeUpload(previous);
  res.json({ user: selfUser(req.user) });
});

/** Data export (privacy): everything we hold about the signed-in user, as JSON. */
router.get('/me/export', async (req, res) => {
  const id = req.user._id;
  const [requests, offers, reviewsWritten, reviewsReceived, conversations, notifications] = await Promise.all([
    ServiceRequest.find({ customer: id }).lean(),
    Offer.find({ provider: id }).lean(),
    Review.find({ customer: id }).lean(),
    Review.find({ provider: id }).lean(),
    Conversation.find({ $or: [{ customer: id }, { provider: id }] }).lean(),
    Notification.find({ user: id }).lean(),
  ]);
  const [transactions, payments] = await Promise.all([
    Transaction.find({ user: id }).lean(),
    Payment.find({ $or: [{ customer: id }, { provider: id }] }).lean(),
  ]);
  const messages = await Message.find({ conversation: { $in: conversations.map((c) => c._id) }, sender: id }).lean();
  res.setHeader('Content-Disposition', `attachment; filename="localfix-data-${id}.json"`);
  res.json({
    exportedAt: new Date(),
    account: selfUser(req.user),
    requests,
    offers,
    reviewsWritten,
    reviewsReceived,
    conversations,
    messagesSent: messages,
    notifications,
    wallet: { balance: await getBalance(id), transactions },
    payments,
  });
});

/**
 * Account deletion (privacy requirement). Open requests and pending offers are withdrawn, personal
 * files are removed, and the account document is deleted. Completed-job history and reviews stay so
 * other users' records remain accurate, but they now show "Deleted user".
 */
router.delete(
  '/me',
  authLimiter, // password-confirmed and irreversible
  validate(z.object({ password: z.string().min(1, 'Enter your password to confirm.'), forfeitBalance: z.boolean().optional().default(false) })),
  async (req, res) => {
    const user = await User.findById(req.user._id).select('+passwordHash');
    if (user.role === 'admin') throw badRequest('Admin accounts cannot be deleted from the app.');
    if (!(await user.comparePassword(req.body.password))) throw badRequest('Incorrect password.', { password: 'Incorrect password.' });

    const id = user._id;

    // Money first: nothing may be lost or left owing when the account disappears.
    const [balance, held, pendingPayout, openDispute] = await Promise.all([
      getBalance(id),
      Payment.exists({ $or: [{ customer: id }, { provider: id }], status: 'held' }),
      Payout.exists({ provider: id, status: 'requested' }),
      Dispute.exists({ $or: [{ customer: id }, { provider: id }], status: 'open' }),
    ]);
    if (held) throw conflict('You have a job with money held in escrow. Complete or cancel it before deleting your account.');
    if (openDispute) throw conflict('You have an open dispute. Your account can be deleted once it is resolved.');
    if (pendingPayout) throw conflict('You have a withdrawal being processed. Wait for it to finish before deleting your account.');
    if (balance < 0) throw conflict('Your wallet owes service fees. Add money to clear the balance before deleting your account.');
    if (balance > 0 && !req.body.forfeitBalance) {
      throw conflict(`Your wallet still holds ${formatPKR(balance)}. Withdraw or spend it first, or confirm that you want to give it up.`);
    }

    // Customer side: cancel open/assigned requests and tell affected providers.
    const active = await ServiceRequest.find({ customer: id, status: { $in: ['open', 'assigned'] } });
    for (const r of active) {
      const offers = await Offer.find({ request: r._id, status: { $in: ['pending', 'accepted'] } }).select('provider');
      await Offer.updateMany({ request: r._id, status: 'pending' }, { $set: { status: 'rejected' } });
      r.status = 'cancelled';
      r.cancelledAt = new Date();
      r.cancelReason = 'Customer deleted their account';
      await r.save();
      await refundOnCancel(r, 'Customer left LocalFix');
      await notify(
        offers.map((o) => o.provider),
        {
          type: 'request_cancelled',
          title: 'A request was cancelled',
          body: `"${r.title}" is no longer available.`,
          link: '/provider/offers',
        }
      );
    }

    // Provider side: withdraw pending offers.
    const pending = await Offer.find({ provider: id, status: 'pending' }).select('request');
    await Offer.updateMany({ provider: id, status: 'pending' }, { $set: { status: 'withdrawn', withdrawnAt: new Date() } });
    for (const o of pending) await refreshOfferStats(o.request);

    // Personal files.
    await removeUpload(user.avatar);
    for (const g of user.provider?.gallery || []) await removeUpload(g.url);

    await Promise.all([
      Notification.deleteMany({ user: id }),
      PushSubscription.deleteMany({ user: id }),
      Report.deleteMany({ reporter: id, status: 'open' }),
      Session.deleteMany({ user: id }),
      Wallet.deleteOne({ user: id }),
      User.updateMany({ $or: [{ favorites: id }, { blocked: id }] }, { $pull: { favorites: id, blocked: id } }),
    ]);
    await User.deleteOne({ _id: id });
    disconnectUser(id);
    clearSessionCookie(res);
    res.json({ ok: true });
  }
);

export default router;
