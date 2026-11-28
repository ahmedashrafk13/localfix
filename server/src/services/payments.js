import crypto from 'node:crypto';
import { Offer } from '../models/Offer.js';
import { Payment, Promo } from '../models/Payment.js';
import { ServiceRequest } from '../models/ServiceRequest.js';
import { Setting } from '../models/Setting.js';
import { User } from '../models/User.js';
import { HttpError, badRequest, conflict, sameId } from '../utils/http.js';
import { formatPKR, systemNote } from './marketplace.js';
import { notify } from './notify.js';
import { getSettings } from './settings.js';
import { move } from './wallet.js';
import { paymentEvents } from '../utils/metrics.js';

/* ---------- Payment gateway ---------- */

/**
 * The sandbox gateway approves every charge except the documented decline token, so the whole
 * money flow can be demonstrated without a merchant account. A real provider (Safepay, PayFast,
 * Stripe) is plugged in by passing an object with the same `charge` method to setGateway().
 */
const sandboxGateway = {
  name: 'sandbox',
  async charge({ amount, method, token }) {
    if (token === 'tok_decline') return { ok: false, message: 'The payment was declined by the bank (sandbox decline token).' };
    return { ok: true, reference: `SBX-${method.toUpperCase()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, amount };
  },
};

let gateway = sandboxGateway;
export function setGateway(next) {
  gateway = next || sandboxGateway;
}
export function gatewayName() {
  return gateway.name;
}

export async function chargeGateway(details) {
  const result = await gateway.charge(details);
  if (!result.ok) throw new HttpError(402, result.message || 'The payment could not be completed.');
  return result;
}

/* ---------- Promo codes ---------- */

/** Validates a promo code for a customer and an amount. Returns the promo and the discount in rupees. */
export async function quotePromo(code, amount, customerId) {
  const promo = await Promo.findOne({
    code: String(code || '')
      .trim()
      .toUpperCase(),
    active: true,
  });
  if (!promo) throw badRequest('That promo code is not valid.', { promoCode: 'Not a valid code.' });
  if (promo.expiresAt && promo.expiresAt < new Date()) throw badRequest('That promo code has expired.', { promoCode: 'Expired.' });
  if (promo.usageLimit && promo.used >= promo.usageLimit) throw badRequest('That promo code has been fully used.', { promoCode: 'No longer available.' });
  if (amount < (promo.minAmount || 0)) {
    throw badRequest(`This code needs a job of at least ${formatPKR(promo.minAmount)}.`, { promoCode: 'Job amount is too low for this code.' });
  }
  if (await Payment.exists({ customer: customerId, promoCode: promo.code, status: { $nin: ['refunded', 'cancelled'] } })) {
    throw badRequest('You have already used this promo code.', { promoCode: 'Already used.' });
  }
  if (promo.firstJobOnly && (await Payment.exists({ customer: customerId, status: { $in: ['released', 'cash_paid'] } }))) {
    throw badRequest('This code is for your first job only.', { promoCode: 'First job only.' });
  }
  let discount = promo.kind === 'percent' ? Math.round((amount * promo.value) / 100) : promo.value;
  if (promo.maxDiscount) discount = Math.min(discount, promo.maxDiscount);
  discount = Math.min(discount, amount);
  return { promo, discount };
}

/* ---------- Helpers ---------- */

async function nextInvoiceNo() {
  const doc = await Setting.findOneAndUpdate({ key: 'invoiceSeq' }, { $inc: { value: 1 } }, { upsert: true, new: true });
  return `LF-${new Date().getFullYear()}-${String(doc.value).padStart(6, '0')}`;
}

function feeFor(amount, percent) {
  return Math.round((amount * percent) / 100);
}

async function setRequestPaymentStatus(requestId, status) {
  await ServiceRequest.updateOne({ _id: requestId }, { $set: { paymentStatus: status } });
}

export function serializePayment(p, viewer) {
  if (!p) return null;
  const isProvider = viewer && sameId(p.provider, viewer._id);
  const isAdmin = viewer?.role === 'admin';
  return {
    id: p._id.toString(),
    method: p.method,
    status: p.status,
    amount: p.amount,
    discount: p.discount || 0,
    promoCode: p.promoCode || '',
    customerPays: p.amount - (p.discount || 0),
    ...(isProvider || isAdmin ? { feePercent: p.feePercent, fee: p.fee, providerReceives: p.amount - p.fee } : {}),
    refundAmount: p.refundAmount || 0,
    tip: p.tip || 0,
    disputed: Boolean(p.disputed),
    invoiceNo: p.invoiceNo,
    heldAt: p.heldAt || null,
    releasedAt: p.releasedAt || null,
    refundedAt: p.refundedAt || null,
    createdAt: p.createdAt,
  };
}

/* ---------- Lifecycle ---------- */

/**
 * The customer chooses how to pay for a hired job.
 * "wallet" moves the price from the customer's wallet into escrow; "cash" records that the provider
 * will be paid in person. A cash choice can be upgraded to escrow while the job is in progress.
 */
export async function choosePayment(request, offer, customer, { method, promoCode }) {
  if (request.status !== 'assigned') throw conflict('Payment can only be set up while a job is in progress.');
  const settings = await getSettings();
  let payment = await Payment.findOne({ request: request._id });
  if (payment && payment.status !== 'cash_due') throw conflict('This job has already been paid for.');
  if (payment && method === 'cash') return payment;

  const amount = offer.price;
  const feePercent = settings.commissionPercent;
  let discount = 0;
  let promo = null;
  if (method === 'wallet' && promoCode) ({ promo, discount } = await quotePromo(promoCode, amount, customer._id));

  const base = {
    offer: offer._id,
    customer: customer._id,
    provider: request.assignedProvider,
    method,
    amount,
    feePercent,
    fee: feeFor(amount, feePercent),
  };

  if (method === 'cash') {
    payment = await Payment.create({ ...base, request: request._id, status: 'cash_due', invoiceNo: await nextInvoiceNo() });
    await setRequestPaymentStatus(request._id, 'cash_due');
    paymentEvents.inc({ event: 'cash_due' });
    await systemNote(request._id, request.assignedProvider, `Payment: ${formatPKR(amount)} in cash, paid to the provider when the job is done.`);
    return payment;
  }

  // Take the money first; if this throws (balance too low) nothing else has changed.
  const hold = await move(customer._id, -(amount - discount), 'escrow_hold', { request: request._id, note: `Held for "${request.title}"` });
  const fields = { ...base, status: 'held', discount, promoCode: promo?.code || '', heldAt: new Date() };
  if (payment) {
    Object.assign(payment, fields);
    await payment.save();
  } else {
    payment = await Payment.create({ ...fields, request: request._id, invoiceNo: await nextInvoiceNo() });
  }
  if (hold) {
    hold.payment = payment._id;
    await hold.save();
  }
  if (promo) await Promo.updateOne({ _id: promo._id }, { $inc: { used: 1 } });
  await setRequestPaymentStatus(request._id, 'held');
  paymentEvents.inc({ event: 'held' });
  await notify(request.assignedProvider, {
    type: 'payment',
    title: 'Payment secured',
    body: `${formatPKR(amount)} for "${request.title}" is held safely by LocalFix and is released to you when the customer confirms the job.`,
    link: `/requests/${request._id}`,
  });
  await systemNote(request._id, request.assignedProvider, `Payment secured: ${formatPKR(amount)} is held by LocalFix until the job is confirmed complete.`);
  return payment;
}

async function releaseToProvider(payment, request, amount = payment.amount) {
  const fee = feeFor(amount, payment.feePercent);
  await move(payment.provider, amount - fee, 'earning', {
    request: payment.request,
    payment: payment._id,
    note: `"${request.title}" (${formatPKR(amount)} less ${payment.feePercent}% service fee)`,
  });
  return fee;
}

/**
 * Called when the customer confirms the job is complete. Escrow is released to the provider less
 * the commission. A cash job is marked paid and the commission is charged to the provider's wallet.
 * A job with no payment choice is treated as cash. Disputed money stays frozen for an admin.
 */
export async function settleOnCompletion(request) {
  const settings = await getSettings();
  let payment = await Payment.findOne({ request: request._id });
  if (!payment) {
    const feePercent = settings.commissionPercent;
    const offer = request.acceptedOffer ? await Offer.findById(request.acceptedOffer).select('price').lean() : null;
    if (!offer) return null;
    payment = await Payment.create({
      request: request._id,
      offer: offer._id,
      customer: request.customer,
      provider: request.assignedProvider,
      method: 'cash',
      status: 'cash_due',
      amount: offer.price,
      feePercent,
      fee: feeFor(offer.price, feePercent),
      invoiceNo: await nextInvoiceNo(),
    });
  }

  if (payment.status === 'held' && !payment.disputed) {
    await releaseToProvider(payment, request);
    payment.status = 'released';
    paymentEvents.inc({ event: 'released' });
    payment.releasedAt = new Date();
    await payment.save();
    await notify(payment.provider, {
      type: 'payment',
      title: `${formatPKR(payment.amount - payment.fee)} added to your wallet`,
      body: `Payment for "${request.title}" was released. You can withdraw it from your wallet.`,
      link: '/wallet',
    });
  } else if (payment.status === 'cash_due') {
    payment.status = 'cash_paid';
    paymentEvents.inc({ event: 'cash_paid' });
    payment.releasedAt = new Date();
    await payment.save();
    await move(payment.provider, -payment.fee, 'commission', {
      request: request._id,
      payment: payment._id,
      note: `${payment.feePercent}% service fee on cash job "${request.title}"`,
      allowNegative: true,
    });
  }
  await setRequestPaymentStatus(request._id, payment.status);
  await rewardReferral(request.customer);
  return payment;
}

/** Called when a hired job is cancelled or the provider drops out: escrow goes back to the customer. */
export async function refundOnCancel(request, note = 'Job cancelled') {
  const payment = await Payment.findOne({ request: request._id });
  if (!payment) return null;
  if (payment.status === 'held') {
    await move(payment.customer, payment.amount - payment.discount, 'escrow_refund', {
      request: request._id,
      payment: payment._id,
      note: `${note}: "${request.title}"`,
    });
    payment.status = 'refunded';
    paymentEvents.inc({ event: 'refunded' });
    payment.refundAmount = payment.amount - payment.discount;
    payment.refundedAt = new Date();
    await payment.save();
    await notify(payment.customer, {
      type: 'payment',
      title: `${formatPKR(payment.refundAmount)} refunded to your wallet`,
      body: `The payment held for "${request.title}" was returned.`,
      link: '/wallet',
    });
  } else if (payment.status === 'cash_due') {
    payment.status = 'cancelled';
    await payment.save();
  } else {
    return payment;
  }
  await setRequestPaymentStatus(request._id, payment.status);
  return payment;
}

/** A thank-you tip from the customer's wallet straight to the provider. No commission is taken. */
export async function sendTip(request, customer, amount) {
  if (request.status !== 'completed') throw conflict('You can tip once the job is completed.');
  const payment = await Payment.findOne({ request: request._id });
  if (!payment) throw conflict('This job has no payment record.');
  if (payment.tip) throw conflict('You have already tipped for this job.');
  await move(customer._id, -amount, 'tip_sent', { request: request._id, payment: payment._id, note: `Tip for "${request.title}"` });
  await move(request.assignedProvider, amount, 'tip_received', { request: request._id, payment: payment._id, note: `Tip from ${customer.name}` });
  payment.tip = amount;
  await payment.save();
  await notify(request.assignedProvider, {
    type: 'payment',
    title: `You received a ${formatPKR(amount)} tip`,
    body: `${customer.name} tipped you for "${request.title}".`,
    link: '/wallet',
  });
  return payment;
}

/**
 * Moves the money for an admin's decision on a dispute.
 * - Escrow still held: the refund comes out of escrow and the rest (less commission) goes to the provider.
 * - Already released: the refund is credited to the customer and taken back from the provider's wallet.
 * - Cash jobs: no money is held by the platform, so only the decision is recorded.
 */
export async function resolveDisputeMoney(payment, request, resolution, partialAmount = 0) {
  if (!payment) return 0;
  const paid = payment.amount - payment.discount;
  let refund = 0;
  if (resolution === 'refund_full') refund = paid;
  if (resolution === 'refund_partial') refund = Math.min(Math.max(0, Math.round(partialAmount)), paid);

  if (payment.method === 'wallet' && payment.status === 'held') {
    if (resolution === 'no_action' && request.status !== 'completed') {
      payment.disputed = false;
      await payment.save();
      return 0;
    }
    if (refund)
      await move(payment.customer, refund, 'dispute_refund', { request: request._id, payment: payment._id, note: `Dispute refund: "${request.title}"` });
    const toProvider = payment.amount - Math.round((refund * payment.amount) / (paid || 1));
    if (toProvider > 0) payment.fee = await releaseToProvider(payment, request, toProvider);
    else payment.fee = 0;
    payment.status = refund >= paid ? 'refunded' : refund ? 'partially_refunded' : 'released';
    payment.refundAmount = refund;
    payment[refund >= paid ? 'refundedAt' : 'releasedAt'] = new Date();
  } else if (payment.method === 'wallet' && payment.status === 'released' && refund) {
    await move(payment.customer, refund, 'dispute_refund', { request: request._id, payment: payment._id, note: `Dispute refund: "${request.title}"` });
    await move(payment.provider, -refund, 'dispute_clawback', {
      request: request._id,
      payment: payment._id,
      note: `Dispute decision: "${request.title}"`,
      allowNegative: true,
    });
    payment.status = refund >= paid ? 'refunded' : 'partially_refunded';
    payment.refundAmount = refund;
    payment.refundedAt = new Date();
  } else {
    refund = 0;
  }
  payment.disputed = false;
  await payment.save();
  await setRequestPaymentStatus(request._id, payment.status);
  return refund;
}

/* ---------- Referrals ---------- */

export function makeReferralCode(name = '') {
  const stem = String(name)
    .replace(/[^a-z]/gi, '')
    .slice(0, 4)
    .toUpperCase()
    .padEnd(4, 'X');
  return `${stem}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

/** Both people get the bonus once the invited person's first job is completed. */
export async function rewardReferral(customerId) {
  const user = await User.findOneAndUpdate(
    { _id: customerId, referredBy: { $exists: true, $ne: null }, referralRewarded: false },
    { $set: { referralRewarded: true } }
  );
  if (!user) return;
  const { referralBonus } = await getSettings();
  if (!referralBonus) return;
  await move(user._id, referralBonus, 'referral_bonus', { note: 'Welcome bonus for your first completed job' });
  await notify(user._id, {
    type: 'referral',
    title: `${formatPKR(referralBonus)} bonus added`,
    body: 'Thanks for completing your first job on LocalFix.',
    link: '/wallet',
  });
  const inviter = await User.findOne({ _id: user.referredBy, status: 'active' }).select('_id');
  if (!inviter) return;
  await move(inviter._id, referralBonus, 'referral_bonus', { note: `${user.name} completed a first job` });
  await notify(inviter._id, {
    type: 'referral',
    title: `${formatPKR(referralBonus)} referral bonus`,
    body: `${user.name} joined with your code and completed a first job.`,
    link: '/wallet',
  });
}
