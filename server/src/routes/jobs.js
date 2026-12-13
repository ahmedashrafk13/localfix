// Everything that happens to a request after a provider is hired: payment and escrow, live job
// progress, rescheduling, tips, invoices, rating the customer, and opening a dispute.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { imageUpload, saveImage } from '../middleware/upload.js';
import { parseMultipartJson, validate } from '../middleware/validate.js';
import { Dispute, Offer, Payment, ServiceRequest, User } from '../models/index.js';
import { DISPUTE_REASONS } from '../models/Dispute.js';
import { claimRequestStatus, formatPKR, refreshOfferStats, systemNote } from '../services/marketplace.js';
import { notify, notifyAdmins } from '../services/notify.js';
import { choosePayment, refundOnCancel, sendTip, serializePayment } from '../services/payments.js';
import { getLive, recordPosition, stopTracking } from '../services/tracking.js';
import { getBalance } from '../services/wallet.js';
import { emitToUser, emitToUsers } from '../socket/index.js';
import { assertObjectId, badRequest, conflict, forbidden, isObjectId, notFound, sameId } from '../utils/http.js';
import { serializeRequest } from '../utils/serialize.js';
import { serializeDispute } from './disputes.js';
import { loadRequest } from './requests.js';

const router = Router();
router.use(requireAuth);

/** Loads a request and says how the signed-in user relates to it. Throws unless they are a party (or an admin). */
async function loadParty(req, { allowAdmin = false } = {}) {
  assertObjectId(req.params.id, 'Request');
  const r = await ServiceRequest.findById(req.params.id);
  if (!r) throw notFound('Request not found.');
  const isCustomer = sameId(r.customer, req.user._id);
  const isProvider = Boolean(r.assignedProvider) && sameId(r.assignedProvider, req.user._id);
  if (!isCustomer && !isProvider && !(allowAdmin && req.user.role === 'admin')) throw forbidden();
  return { r, isCustomer, isProvider, otherId: isCustomer ? r.assignedProvider : r.customer };
}

async function respond(res, r, user, status = 200) {
  const full = await loadRequest(r._id);
  res.status(status).json({ request: serializeRequest(full, user) });
}

const when = (date) =>
  new Date(date).toLocaleString('en-PK', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });

/* ---------- Payment ---------- */

router.get('/:id/payment', async (req, res) => {
  const { r, isCustomer } = await loadParty(req, { allowAdmin: true });
  const payment = await Payment.findOne({ request: r._id });
  const offer = r.acceptedOffer ? await Offer.findById(r.acceptedOffer).select('price').lean() : null;
  res.json({
    payment: serializePayment(payment, req.user),
    amount: offer?.price ?? null,
    ...(isCustomer ? { walletBalance: await getBalance(req.user._id) } : {}),
  });
});

const paymentSchema = z.object({
  method: z.enum(['wallet', 'cash']),
  promoCode: z.string().trim().max(20).optional().default(''),
});

/** The customer chooses how to pay: from the wallet into escrow, or in cash to the provider. */
router.post('/:id/payment', requireRole('customer'), writeLimiter, validate(paymentSchema), async (req, res) => {
  const { r, isCustomer } = await loadParty(req);
  if (!isCustomer) throw forbidden();
  const offer = await Offer.findById(r.acceptedOffer);
  if (!offer) throw conflict('Choose a provider before paying.');
  const payment = await choosePayment(r, offer, req.user, req.body);
  r.timeline.push({ type: payment.method === 'wallet' ? 'payment_secured' : 'payment_cash', by: req.user._id });
  await r.save();
  emitToUser(r.assignedProvider, 'request:updated', { id: r._id.toString(), status: r.status });
  res.status(201).json({ payment: serializePayment(payment, req.user), walletBalance: await getBalance(req.user._id) });
});

router.post(
  '/:id/tip',
  requireRole('customer'),
  writeLimiter,
  validate(z.object({ amount: z.coerce.number().int().min(50, 'The minimum tip is Rs 50.').max(50_000) })),
  async (req, res) => {
    const { r, isCustomer } = await loadParty(req);
    if (!isCustomer) throw forbidden();
    const payment = await sendTip(r, req.user, req.body.amount);
    res.status(201).json({ payment: serializePayment(payment, req.user), walletBalance: await getBalance(req.user._id) });
  }
);

/** Everything needed to print a receipt: the two parties, the line items and the totals. */
router.get('/:id/invoice', async (req, res) => {
  const { r } = await loadParty(req, { allowAdmin: true });
  const payment = await Payment.findOne({ request: r._id });
  if (!payment) throw notFound('This job has no invoice yet.');
  const [customer, provider, offer, full] = await Promise.all([
    User.findById(payment.customer).select('name email phone city area'),
    User.findById(payment.provider).select('name email phone city area provider.headline'),
    Offer.findById(payment.offer).select('details warrantyDays includesMaterials').lean(),
    loadRequest(r._id),
  ]);
  const isProviderView = sameId(payment.provider, req.user._id) || req.user.role === 'admin';
  res.json({
    invoice: {
      number: payment.invoiceNo,
      issuedAt: payment.releasedAt || payment.heldAt || payment.createdAt,
      status: payment.status,
      method: payment.method,
      request: {
        id: r._id.toString(),
        title: r.title,
        category: full.category?.name || '',
        area: r.location.area,
        city: r.location.city,
        completedAt: r.completedAt || null,
      },
      customer: customer ? { name: customer.name, email: customer.email, phone: customer.phone, city: customer.city } : { name: 'Deleted user' },
      provider: provider
        ? { name: provider.name, email: provider.email, phone: provider.phone, city: provider.city, headline: provider.provider?.headline || '' }
        : { name: 'Deleted user' },
      lines: [
        { label: r.title, detail: offer?.details || '', amount: payment.amount },
        ...(payment.discount ? [{ label: `Promo code ${payment.promoCode}`, detail: 'Discount paid by LocalFix', amount: -payment.discount }] : []),
        ...(payment.tip ? [{ label: 'Tip', detail: 'Paid in full to the provider', amount: payment.tip }] : []),
      ],
      total: payment.amount - payment.discount + (payment.tip || 0),
      refunded: payment.refundAmount || 0,
      warrantyDays: offer?.warrantyDays || 0,
      includesMaterials: Boolean(offer?.includesMaterials),
      ...(isProviderView ? { fee: payment.fee, feePercent: payment.feePercent, providerReceives: payment.amount - payment.fee + (payment.tip || 0) } : {}),
    },
  });
});

/* ---------- Live progress ---------- */

const PROGRESS_TEXT = {
  on_the_way: { title: 'is on the way', note: 'is on the way to you.' },
  arrived: { title: 'has arrived', note: 'has arrived.' },
  working: { title: 'started the work', note: 'started the work.' },
};

/** The hired provider reports where they are: on the way, arrived, working. */
router.post('/:id/progress', requireRole('provider'), validate(z.object({ step: z.enum(['on_the_way', 'arrived', 'working']) })), async (req, res) => {
  const { r, isProvider } = await loadParty(req);
  if (!isProvider) throw forbidden('Only the selected provider can do this.');
  if (r.status !== 'assigned') throw conflict('This job is not in progress.');
  if (r.progress === 'done') throw conflict('You already marked this job as done.');
  const { step } = req.body;
  if (r.progress === step) return respond(res, r, req.user);
  r.progress = step;
  r.timeline.push({ type: step, by: req.user._id });
  await r.save();
  if (step !== 'on_the_way') await stopTracking(r);
  const text = PROGRESS_TEXT[step];
  await notify(r.customer, { type: 'job_progress', title: `${req.user.name} ${text.title}`, body: `For "${r.title}".`, link: `/requests/${r._id}` });
  await systemNote(r._id, req.user._id, `${req.user.name} ${text.note}`);
  emitToUser(r.customer, 'request:updated', { id: r._id.toString(), status: r.status, progress: step });
  await respond(res, r, req.user);
});

/* ---------- Live tracking while the provider is on the way ---------- */

const positionSchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  accuracy: z.coerce.number().min(0).max(100_000).optional(),
  heading: z.coerce.number().min(0).max(360).nullable().optional(),
  speed: z.coerce.number().min(0).max(100).nullable().optional(),
});

/** The provider's phone reports its GPS position (every few seconds) while on the way. */
router.post('/:id/location', requireRole('provider'), validate(positionSchema), async (req, res) => {
  const { r, isProvider } = await loadParty(req);
  if (!isProvider) throw forbidden('Only the selected provider can share a location.');
  if (r.status !== 'assigned' || r.progress !== 'on_the_way') throw conflict('Live location is shared only while you are on the way.');
  res.json({ live: await recordPosition(r, req.user, req.body) });
});

/** Where the provider is now, with the ETA. Null when they are not on the way or the signal is old. */
router.get('/:id/location', async (req, res) => {
  const { r } = await loadParty(req, { allowAdmin: true });
  res.json({ live: await getLive(r) });
});

/* ---------- Rescheduling ---------- */

const rescheduleSchema = z.object({
  date: z.coerce.date().refine((d) => d.getTime() > Date.now() + 10 * 60_000, 'Choose a time at least 10 minutes from now.'),
  note: z.string().trim().max(300).optional().default(''),
});

/** Either side proposes a new time for the visit. It only changes once the other side agrees. */
router.post('/:id/reschedule', writeLimiter, validate(rescheduleSchema), async (req, res) => {
  const { r, otherId } = await loadParty(req);
  if (r.status !== 'assigned') throw conflict('Only a job in progress can be rescheduled.');
  if (req.body.date.getTime() > Date.now() + 60 * 86_400_000) throw badRequest('Choose a time within the next 60 days.', { date: 'Too far ahead.' });
  r.reschedule = { proposedBy: req.user._id, date: req.body.date, note: req.body.note, status: 'pending', at: new Date() };
  r.timeline.push({ type: 'reschedule_proposed', by: req.user._id, note: when(req.body.date) });
  await r.save();
  await notify(otherId, {
    type: 'schedule',
    title: `${req.user.name} asked to move the visit`,
    body: `New time proposed for "${r.title}": ${when(req.body.date)}.${req.body.note ? ` "${req.body.note}"` : ''}`,
    link: `/requests/${r._id}`,
  });
  await systemNote(r._id, r.assignedProvider, `${req.user.name} proposed a new time: ${when(req.body.date)}.`);
  emitToUser(otherId, 'request:updated', { id: r._id.toString(), status: r.status });
  await respond(res, r, req.user);
});

router.post('/:id/reschedule/respond', validate(z.object({ accept: z.boolean() })), async (req, res) => {
  const { r, otherId } = await loadParty(req);
  if (r.reschedule?.status !== 'pending') throw conflict('There is no new time waiting for an answer.');
  if (sameId(r.reschedule.proposedBy, req.user._id)) throw forbidden('The other person has to answer your proposal.');
  const { accept } = req.body;
  r.reschedule.status = accept ? 'accepted' : 'declined';
  if (accept) {
    r.scheduledFor = r.reschedule.date;
    if (r.progress !== 'done') r.progress = 'scheduled';
  }
  r.timeline.push({ type: accept ? 'rescheduled' : 'reschedule_declined', by: req.user._id, note: when(r.reschedule.date) });
  await r.save();
  await notify(otherId, {
    type: 'schedule',
    title: accept ? 'New time confirmed' : 'New time declined',
    body: accept
      ? `"${r.title}" is now booked for ${when(r.scheduledFor)}.`
      : `${req.user.name} could not make ${when(r.reschedule.date)}. The original time stands.`,
    link: `/requests/${r._id}`,
  });
  await systemNote(r._id, r.assignedProvider, accept ? `The visit is now booked for ${when(r.scheduledFor)}.` : `${req.user.name} declined the proposed time.`);
  emitToUser(otherId, 'request:updated', { id: r._id.toString(), status: r.status });
  await respond(res, r, req.user);
});

/* ---------- Provider withdraws from a job ---------- */

/**
 * The hired provider cannot do the job after all. The request re-opens, the offers that lost out
 * come back so the customer can pick another one, and any money in escrow is refunded at once.
 */
router.post(
  '/:id/provider-cancel',
  requireRole('provider'),
  validate(z.object({ reason: z.string().trim().min(5, 'Tell the customer why.').max(300) })),
  async (req, res) => {
    const { r, isProvider } = await loadParty(req);
    if (!isProvider) throw forbidden('Only the selected provider can do this.');
    if (r.status !== 'assigned') throw conflict('This job is not in progress.');
    if (r.providerMarkedDoneAt) throw conflict('You already marked this job as done. Ask the customer to cancel instead.');
    if (!(await claimRequestStatus(r, 'open'))) throw conflict('This job changed a moment ago. Reload the page and try again.');

    await refundOnCancel(r, 'Provider withdrew');
    await Payment.deleteOne({ request: r._id, status: { $in: ['refunded', 'cancelled'] }, disputed: false }); // a fresh payment for the next hire
    await Offer.updateOne({ _id: r.acceptedOffer }, { $set: { status: 'withdrawn', withdrawnAt: new Date() }, $unset: { acceptedAt: 1 } });
    const revived = await Offer.find({ request: r._id, status: 'rejected' }).select('provider').lean();
    await Offer.updateMany({ request: r._id, status: 'rejected' }, { $set: { status: 'pending' } });

    r.status = 'open';
    r.acceptedOffer = undefined;
    r.assignedProvider = undefined;
    r.assignedAt = undefined;
    r.scheduledFor = undefined;
    r.reschedule = undefined;
    r.progress = undefined;
    r.paymentStatus = '';
    r.timeline.push({ type: 'provider_withdrew', by: req.user._id, note: req.body.reason });
    await r.save();
    await refreshOfferStats(r._id);

    await notify(r.customer, {
      type: 'request_cancelled',
      title: `${req.user.name} can no longer do the job`,
      body: `"${r.title}" is open again${revived.length ? ` with ${revived.length} other offer${revived.length === 1 ? '' : 's'} to choose from` : ''}. Reason: ${req.body.reason}`,
      link: `/requests/${r._id}`,
    });
    await notify(
      revived.map((o) => o.provider),
      {
        type: 'new_request',
        title: 'A job is open again',
        body: `"${r.title}" needs a provider. Your offer is back in the running.`,
        link: `/requests/${r._id}`,
      }
    );
    await systemNote(r._id, req.user._id, `${req.user.name} withdrew from this job: ${req.body.reason}`);
    emitToUsers([r.customer, ...revived.map((o) => o.provider)], 'request:updated', { id: r._id.toString(), status: 'open' });
    res.json({ ok: true, requestId: r._id.toString() });
  }
);

/* ---------- Invite a provider to quote ---------- */

router.post(
  '/:id/invite',
  requireRole('customer'),
  writeLimiter,
  validate(z.object({ providerId: z.string().refine(isObjectId, 'Invalid provider.') })),
  async (req, res) => {
    assertObjectId(req.params.id, 'Request');
    const r = await ServiceRequest.findById(req.params.id);
    if (!r || r.removed) throw notFound('Request not found.');
    if (!sameId(r.customer, req.user._id)) throw forbidden();
    if (r.status !== 'open') throw conflict('Only open requests can receive new offers.');
    if (r.invitedProviders.some((id) => sameId(id, req.body.providerId))) return res.json({ ok: true, alreadyInvited: true });
    if (r.invitedProviders.length >= 5) throw conflict('You can invite up to 5 providers per request.');
    const provider = await User.findOne({ _id: req.body.providerId, role: 'provider', status: 'active', 'provider.verification.status': 'verified' }).select(
      'name blocked'
    );
    if (!provider) throw notFound('That provider is not available.');
    if ((provider.blocked || []).some((id) => sameId(id, req.user._id)) || (req.user.blocked || []).some((id) => sameId(id, provider._id))) {
      throw forbidden('You cannot invite this provider.');
    }
    r.invitedProviders.push(provider._id);
    await r.save();
    await notify(provider._id, {
      type: 'invite',
      title: `${req.user.name.split(' ')[0]} asked you for a quote`,
      body: `"${r.title}" in ${r.location.area}. You were invited by name, so reply soon.`,
      link: `/requests/${r._id}`,
    });
    emitToUser(provider._id, 'request:new', { id: r._id.toString(), title: r.title, area: r.location.area });
    res.status(201).json({ ok: true, invited: r.invitedProviders.length });
  }
);

/* ---------- The provider rates the customer ---------- */

const rateSchema = z.object({
  rating: z.coerce.number().int().min(1, 'Choose a rating from 1 to 5 stars.').max(5),
  comment: z.string().trim().max(500).optional().default(''),
});

router.post('/:id/rate-customer', requireRole('provider'), validate(rateSchema), async (req, res) => {
  const { r, isProvider } = await loadParty(req);
  if (!isProvider) throw forbidden('Only the provider who did this job can rate the customer.');
  if (r.status !== 'completed') throw conflict('You can rate the customer once the job is completed.');
  if (r.customerRating?.rating) throw conflict('You have already rated this customer.');
  r.customerRating = { rating: req.body.rating, comment: req.body.comment, at: new Date() };
  await r.save();
  const [stats] = await ServiceRequest.aggregate([
    { $match: { customer: r.customer, 'customerRating.rating': { $gte: 1 } } },
    { $group: { _id: null, avg: { $avg: '$customerRating.rating' }, n: { $sum: 1 } } },
  ]);
  await User.updateOne({ _id: r.customer }, { $set: { customerRatingAvg: stats ? Math.round(stats.avg * 100) / 100 : 0, customerRatingCount: stats?.n || 0 } });
  await respond(res, r, req.user, 201);
});

/* ---------- Disputes ---------- */

const disputeSchema = z.object({
  reason: z.enum(DISPUTE_REASONS),
  description: z.string().trim().min(20, 'Explain what went wrong in at least 20 characters.').max(2000),
});

const DISPUTE_WINDOW_DAYS = 14;

/** Opens a dispute on a hired job. Money still in escrow is frozen until an admin decides. */
router.post('/:id/dispute', writeLimiter, imageUpload.array('evidence', 4), parseMultipartJson, validate(disputeSchema), async (req, res) => {
  const { r, otherId } = await loadParty(req);
  if (!r.assignedProvider) throw conflict('A dispute needs a hired provider.');
  if (!['assigned', 'completed'].includes(r.status)) throw conflict('This request cannot be disputed.');
  if (r.status === 'completed' && Date.now() - r.completedAt.getTime() > DISPUTE_WINDOW_DAYS * 86_400_000) {
    throw conflict(`Disputes must be opened within ${DISPUTE_WINDOW_DAYS} days of the job being completed.`);
  }
  if (await Dispute.exists({ request: r._id, status: 'open' })) throw conflict('There is already an open dispute for this job.');

  const evidence = [];
  for (const file of req.files || []) evidence.push(await saveImage(file, 'disputes', { privateDir: true }));

  const payment = await Payment.findOne({ request: r._id });
  const dispute = await Dispute.create({
    request: r._id,
    payment: payment?._id,
    customer: r.customer,
    provider: r.assignedProvider,
    openedBy: req.user._id,
    reason: req.body.reason,
    description: req.body.description,
    evidence,
  });
  if (payment) {
    payment.disputed = true;
    await payment.save();
  }
  r.timeline.push({ type: 'dispute_opened', by: req.user._id });
  await r.save();

  await notify(otherId, {
    type: 'dispute',
    title: 'A dispute was opened',
    body: `${req.user.name} opened a dispute about "${r.title}". Add your side of the story so our team can decide fairly.`,
    link: `/disputes/${dispute._id}`,
  });
  await notifyAdmins({
    type: 'dispute',
    title: 'New dispute to review',
    body: `"${r.title}"${payment ? ` (${formatPKR(payment.amount)}, ${payment.method})` : ''}: ${req.body.description.slice(0, 100)}`,
    link: '/admin/disputes',
  });
  await systemNote(r._id, r.assignedProvider, 'A dispute was opened for this job. The LocalFix team will review it.');
  const full = await Dispute.findById(dispute._id).populate('request', 'title status').populate('customer provider', 'name avatar role');
  res.status(201).json({ dispute: serializeDispute(full, req.user) });
});

export default router;
