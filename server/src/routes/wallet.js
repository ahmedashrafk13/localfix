import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireRole } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { Payment, Payout, Transaction, User } from '../models/index.js';
import { PAYOUT_METHODS } from '../models/Payment.js';
import { TRANSACTION_TYPES } from '../models/Wallet.js';
import { formatPKR } from '../services/marketplace.js';
import { notifyAdmins } from '../services/notify.js';
import { confirmTopupSession, createTopupSession, STRIPE_MIN_TOPUP, stripeEnabled } from '../integrations/stripe.js';
import { createPayfastCheckout, getPayfastOrder, payfastEnabled } from '../integrations/payfast.js';
import { chargeGateway, gatewayName, quotePromo } from '../services/payments.js';
import { getSettings } from '../services/settings.js';
import { getWallet, move, serializeTransaction } from '../services/wallet.js';
import { badRequest, conflict, forbidden, pageResult, paginate } from '../utils/http.js';

const router = Router();
// Admins manage money from the admin area; they have no personal wallet.
router.use(requireRole('customer', 'provider'));

export function serializePayout(p, { admin = false } = {}) {
  return {
    id: p._id.toString(),
    amount: p.amount,
    method: p.method,
    accountTitle: p.accountTitle,
    accountLast4: p.accountLast4,
    status: p.status,
    note: p.note || '',
    reference: p.reference || '',
    createdAt: p.createdAt,
    processedAt: p.processedAt || null,
    ...(admin && p.provider?._id
      ? { provider: { id: p.provider._id.toString(), name: p.provider.name, avatar: p.provider.avatar || '', email: p.provider.email } }
      : {}),
  };
}

async function sum(Model, match, field = '$amount') {
  const [row] = await Model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field } } }]);
  return row?.total || 0;
}

/** Balance, money in escrow, month figures, the latest ledger entries and the referral summary. */
router.get('/', async (req, res) => {
  const id = req.user._id;
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const isProvider = req.user.role === 'provider';
  const settings = await getSettings();

  const [wallet, recent, inEscrow, pendingPayouts, monthIn, lifetimeIn, monthOut, invited, rewarded] = await Promise.all([
    getWallet(id),
    Transaction.find({ user: id }).sort({ createdAt: -1 }).limit(8).populate('request', 'title').lean(),
    isProvider
      ? Payment.aggregate([{ $match: { provider: id, status: 'held' } }, { $group: { _id: null, total: { $sum: { $subtract: ['$amount', '$fee'] } } } }]).then(
          (r) => r[0]?.total || 0
        )
      : Payment.aggregate([
          { $match: { customer: id, status: 'held' } },
          { $group: { _id: null, total: { $sum: { $subtract: ['$amount', '$discount'] } } } },
        ]).then((r) => r[0]?.total || 0),
    isProvider ? sum(Payout, { provider: id, status: 'requested' }) : 0,
    isProvider ? sum(Transaction, { user: id, type: { $in: ['earning', 'tip_received'] }, createdAt: { $gte: monthStart } }) : 0,
    isProvider ? sum(Transaction, { user: id, type: { $in: ['earning', 'tip_received'] } }) : 0,
    isProvider ? 0 : sum(Payment, { customer: id, status: { $in: ['released', 'cash_paid', 'partially_refunded'] }, createdAt: { $gte: monthStart } }),
    User.countDocuments({ referredBy: id }),
    User.countDocuments({ referredBy: id, referralRewarded: true }),
  ]);

  res.json({
    balance: wallet.balance,
    currency: 'PKR',
    inEscrow,
    pendingPayouts,
    ...(isProvider ? { earnedThisMonth: monthIn, earnedTotal: lifetimeIn } : { spentThisMonth: monthOut }),
    recent: recent.map(serializeTransaction),
    referral: { code: req.user.referralCode || '', bonus: settings.referralBonus, invited, rewarded },
    limits: { minPayout: settings.minPayout, maxTopup: settings.maxTopup, commissionPercent: settings.commissionPercent },
    gateway: gatewayName(),
    // Card top-ups go through Stripe Checkout when it is configured.
    cardCheckout: stripeEnabled() ? 'stripe' : null,
    // Cards, JazzCash, Easypaisa and bank go through PayFast's hosted checkout when it is configured.
    payfast: payfastEnabled(),
  });
});

router.get('/transactions', async (req, res) => {
  const type = TRANSACTION_TYPES.includes(req.query.type) ? req.query.type : null;
  const filter = { user: req.user._id, ...(type ? { type } : {}) };
  const pg = paginate(req.query, { defaultLimit: 20 });
  const [docs, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate('request', 'title').lean(),
    Transaction.countDocuments(filter),
  ]);
  res.json(pageResult(docs.map(serializeTransaction), total, pg));
});

const topupSchema = z.object({
  amount: z.coerce.number().int('Enter a whole number of rupees.').min(100, 'The minimum top-up is Rs 100.'),
  method: z.enum(['card', 'jazzcash', 'easypaisa', 'bank']),
  // Token from the payment provider. Card details never reach this server.
  token: z.string().trim().max(120).optional().default('tok_sandbox'),
});

/** Add money to the wallet through the payment gateway (the sandbox gateway approves instantly). */
router.post('/topup', writeLimiter, validate(topupSchema), async (req, res) => {
  if (payfastEnabled() && !(req.body.method === 'card' && stripeEnabled())) throw badRequest('Top-ups go through PayFast checkout. Use POST /wallet/payfast.');
  if (req.body.method === 'card' && stripeEnabled()) throw badRequest('Card top-ups go through secure checkout. Use POST /wallet/checkout.');
  const { maxTopup } = await getSettings();
  if (req.body.amount > maxTopup) throw badRequest(`You can add up to ${formatPKR(maxTopup)} at a time.`, { amount: `Maximum ${formatPKR(maxTopup)}.` });
  if (gatewayName() === 'sandbox' && !env.SANDBOX_PAYMENTS) {
    throw forbidden('Instant test top-ups are turned off on this server. Add money through card checkout instead.');
  }
  const charge = await chargeGateway({ amount: req.body.amount, method: req.body.method, token: req.body.token, user: req.user });
  const tx = await move(req.user._id, req.body.amount, 'topup', { note: `Added by ${req.body.method}`, reference: charge.reference });
  res.status(201).json({ transaction: serializeTransaction(tx), balance: tx.balanceAfter });
});

/* ---------- Card top-ups through Stripe Checkout (when configured) ---------- */

const checkoutSchema = z.object({
  amount: z.coerce
    .number()
    .int('Enter a whole number of rupees.')
    .min(STRIPE_MIN_TOPUP, `The minimum card top-up is ${formatPKR(STRIPE_MIN_TOPUP)}.`),
});

/** Starts a hosted Stripe Checkout page for a card top-up. The wallet is credited after payment. */
router.post('/checkout', writeLimiter, validate(checkoutSchema), async (req, res) => {
  if (!stripeEnabled()) throw badRequest('Card checkout is not configured on this server.');
  const { maxTopup } = await getSettings();
  if (req.body.amount > maxTopup) throw badRequest(`You can add up to ${formatPKR(maxTopup)} at a time.`, { amount: `Maximum ${formatPKR(maxTopup)}.` });
  const session = await createTopupSession(req.user, req.body.amount);
  res.status(201).json({ id: session.id, url: session.url });
});

/** Called when the customer comes back from Checkout. Credits the wallet once if Stripe says it is paid. */
router.get('/checkout/:sessionId', async (req, res) => {
  if (!stripeEnabled()) throw badRequest('Card checkout is not configured on this server.');
  if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(req.params.sessionId)) throw badRequest('Unknown checkout session.');
  const result = await confirmTopupSession(req.params.sessionId, req.user._id);
  const wallet = await getWallet(req.user._id);
  res.json({ ...result, balance: wallet.balance });
});

/* ---------- Top-ups through PayFast hosted checkout (when configured) ---------- */

const payfastSchema = z.object({
  amount: z.coerce.number().int('Enter a whole number of rupees.').min(100, 'The minimum top-up is Rs 100.'),
  method: z.enum(['card', 'jazzcash', 'easypaisa', 'bank']).default('card'),
});

/** Starts a PayFast checkout. The browser posts the returned fields to `action`. */
router.post('/payfast', writeLimiter, validate(payfastSchema), async (req, res) => {
  if (!payfastEnabled()) throw badRequest('PayFast checkout is not configured on this server.');
  const { maxTopup } = await getSettings();
  if (req.body.amount > maxTopup) throw badRequest(`You can add up to ${formatPKR(maxTopup)} at a time.`, { amount: `Maximum ${formatPKR(maxTopup)}.` });
  const checkout = await createPayfastCheckout(req.user, req.body.amount, req.body.method);
  res.status(201).json(checkout);
});

/** Status of a PayFast basket, for the Wallet page after the redirect back. */
router.get('/payfast/:basketId', async (req, res) => {
  if (!/^LF[A-Z0-9]{8,30}$/.test(req.params.basketId)) throw badRequest('Unknown payment.');
  const order = await getPayfastOrder(req.params.basketId, req.user._id);
  if (!order) throw badRequest('Unknown payment.');
  const wallet = await getWallet(req.user._id);
  res.json({ ...order, balance: wallet.balance });
});

router.post(
  '/promo/check',
  validate(z.object({ code: z.string().trim().min(3).max(20), amount: z.coerce.number().int().min(1).max(5_000_000) })),
  async (req, res) => {
    const { promo, discount } = await quotePromo(req.body.code, req.body.amount, req.user._id);
    res.json({ code: promo.code, description: promo.description, discount, total: req.body.amount - discount });
  }
);

router.get('/payouts', requireRole('provider'), async (req, res) => {
  const pg = paginate(req.query, { defaultLimit: 20 });
  const filter = { provider: req.user._id };
  const [docs, total] = await Promise.all([Payout.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).lean(), Payout.countDocuments(filter)]);
  res.json(
    pageResult(
      docs.map((p) => serializePayout(p)),
      total,
      pg
    )
  );
});

const payoutSchema = z.object({
  amount: z.coerce.number().int('Enter a whole number of rupees.').min(1),
  method: z.enum(PAYOUT_METHODS),
  accountTitle: z.string().trim().min(3, 'Enter the name on the account.').max(80),
  accountNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^[A-Za-z0-9]{10,34}$/, 'Enter a valid account number, mobile wallet number or IBAN.')),
});

/** Withdraw earnings. The amount leaves the wallet now and an admin sends it to the account given. */
router.post('/payouts', requireRole('provider'), writeLimiter, validate(payoutSchema), async (req, res) => {
  const { minPayout } = await getSettings();
  const d = req.body;
  if (d.amount < minPayout) throw badRequest(`The minimum withdrawal is ${formatPKR(minPayout)}.`, { amount: `Minimum ${formatPKR(minPayout)}.` });
  if ((await Payout.countDocuments({ provider: req.user._id, status: 'requested' })) >= 3) {
    throw conflict('You already have 3 withdrawals being processed. Wait for one to finish.');
  }
  const payout = await Payout.create({ provider: req.user._id, ...d, accountLast4: d.accountNumber.slice(-4) });
  try {
    const tx = await move(req.user._id, -d.amount, 'payout', { payout: payout._id, note: `Withdrawal to ${d.method} ****${payout.accountLast4}` });
    await notifyAdmins({
      type: 'payout',
      title: 'Withdrawal requested',
      body: `${req.user.name} asked to withdraw ${formatPKR(d.amount)}.`,
      link: '/admin/finance',
    });
    res.status(201).json({ payout: serializePayout(payout), balance: tx.balanceAfter });
  } catch (err) {
    await Payout.deleteOne({ _id: payout._id });
    throw err;
  }
});

export default router;
