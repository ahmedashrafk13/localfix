// Sample data for the money side of LocalFix: payments for every hired job, a ledger that adds up
// to each wallet balance, withdrawals, promo codes, disputes, saved providers and addresses.
// Runs inside seedDatabase() before the requests are inserted, so it can add fields to them.
import mongoose from 'mongoose';
import { AuditLog, Dispute, Payment, Payout, Promo, Setting, Transaction, User, Wallet } from '../models/index.js';
import { makeReferralCode } from '../services/payments.js';
import { DEFAULT_SETTINGS, clearSettingsCache } from '../services/settings.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const FEE_PERCENT = DEFAULT_SETTINGS.commissionPercent;

export const COMMERCE_MODELS = [Wallet, Transaction, Payment, Payout, Promo, Dispute, AuditLog];

export async function seedCommerce({ users, requestDocs, offerDocs, rnd, build }) {
  const { int, pick, between } = rnd;
  await Setting.deleteMany({ key: { $in: ['platform', 'invoiceSeq'] } });
  clearSettingsCache();

  const now = Date.now();
  const offerById = new Map(offerDocs.map((o) => [o._id.toString(), o]));
  const keyOf = new Map(Object.entries(users).map(([key, u]) => [u._id.toString(), key]));
  const ledgers = new Map(); // userId -> [{ type, amount, at, ... }]
  const entry = (userId, e) => {
    const id = userId.toString();
    if (!ledgers.has(id)) ledgers.set(id, []);
    ledgers.get(id).push(e);
  };

  const payments = [];
  let invoiceSeq = 0;
  const hired = requestDocs
    .filter((r) => r.acceptedOffer && r.assignedProvider && ['assigned', 'completed'].includes(r.status))
    .sort((a, b) => a.assignedAt - b.assignedAt);

  for (const r of hired) {
    const offer = offerById.get(r.acceptedOffer.toString());
    if (!offer) continue;
    const customerKey = keyOf.get(r.customer.toString());
    const amount = offer.price;
    const fee = Math.round((amount * FEE_PERCENT) / 100);
    const paidAt = new Date(r.assignedAt.getTime() + int(4, 50) * MIN);
    const visit = new Date(r.assignedAt.getTime() + offer.etaMinutes * MIN);

    r.scheduledFor = visit;
    r.timeline = [
      { type: 'posted', by: r.customer, note: '', at: r.createdAt },
      { type: 'hired', by: r.customer, note: users[keyOf.get(r.assignedProvider.toString())]?.name || '', at: r.assignedAt },
    ];

    // The two demo jobs are fixed so the walkthrough always works; the rest are a realistic mix.
    const isAyesha = customerKey === 'c01';
    let method = rnd.rand() < 0.62 ? 'wallet' : 'cash';
    if (r.status === 'assigned' && isAyesha) method = 'wallet';
    // Bilal (the 'plumber on the way' demo) and Mehwish (deleted by a test) pay in cash, so nothing of theirs is in escrow.
    const cashOnly = ['c02', 'c05'].includes(customerKey);
    if (r.status === 'assigned' && cashOnly) method = 'cash';
    const unpaid = r.status === 'assigned' && !isAyesha && !cashOnly && rnd.rand() < 0.2;

    if (r.status === 'completed') {
      r.progress = 'done';
      r.timeline.push({ type: 'on_the_way', by: r.assignedProvider, note: '', at: new Date(visit.getTime() - 25 * MIN) });
      r.timeline.push({ type: 'done', by: r.assignedProvider, note: '', at: r.providerMarkedDoneAt || new Date(r.completedAt.getTime() - 20 * MIN) });
      r.timeline.push({ type: 'completed', by: r.customer, note: '', at: r.completedAt });
      if (rnd.rand() < 0.7) {
        r.customerRating = {
          rating: pick([5, 5, 5, 4, 4, 3]),
          comment: pick(['Clear about the problem and paid on time.', 'Friendly and easy to work with.', 'Had everything ready when I arrived.', '']),
          at: new Date(r.completedAt.getTime() + int(1, 30) * HOUR),
        };
      }
    } else if (r.providerMarkedDoneAt) {
      r.progress = 'done';
      r.timeline.push({ type: 'done', by: r.assignedProvider, note: '', at: r.providerMarkedDoneAt });
    } else if (customerKey === 'c02') {
      r.progress = 'on_the_way';
      r.scheduledFor = new Date(now + 25 * MIN);
      r.timeline.push({ type: 'on_the_way', by: r.assignedProvider, note: '', at: new Date(now - 8 * MIN) });
    } else {
      r.progress = 'scheduled';
      if (visit.getTime() < now) r.scheduledFor = new Date(now + int(2, 30) * HOUR);
    }
    if (unpaid) continue;

    invoiceSeq += 1;
    const tip = r.status === 'completed' && method === 'wallet' && rnd.rand() < 0.18 ? pick([100, 200, 200, 300, 500]) : 0;
    const payment = {
      _id: new mongoose.Types.ObjectId(),
      request: r._id,
      offer: offer._id,
      customer: r.customer,
      provider: r.assignedProvider,
      method,
      status: method === 'wallet' ? (r.status === 'completed' ? 'released' : 'held') : r.status === 'completed' ? 'cash_paid' : 'cash_due',
      amount,
      discount: 0,
      promoCode: '',
      feePercent: FEE_PERCENT,
      fee,
      refundAmount: 0,
      tip,
      disputed: false,
      invoiceNo: `LF-${new Date(paidAt).getFullYear()}-${String(invoiceSeq).padStart(6, '0')}`,
      ...(method === 'wallet' ? { heldAt: paidAt } : {}),
      ...(r.status === 'completed' ? { releasedAt: r.completedAt } : {}),
      createdAt: paidAt,
      updatedAt: r.completedAt || paidAt,
    };
    payments.push(payment);
    r.paymentStatus = payment.status;
    r.timeline.splice(2, 0, { type: method === 'wallet' ? 'payment_secured' : 'payment_cash', by: r.customer, note: '', at: paidAt });

    const link = { request: r._id, payment: payment._id };
    if (method === 'wallet') {
      const topup = Math.ceil((amount + tip) / 1000) * 1000;
      entry(r.customer, {
        type: 'topup',
        amount: topup,
        at: new Date(paidAt.getTime() - 3 * MIN),
        note: `Added by ${pick(['card', 'jazzcash', 'easypaisa'])}`,
        reference: `SBX-${int(100000, 999999)}`,
      });
      entry(r.customer, { type: 'escrow_hold', amount: -amount, at: paidAt, note: `Held for "${r.title}"`, ...link });
      if (r.status === 'completed') {
        entry(r.assignedProvider, {
          type: 'earning',
          amount: amount - fee,
          at: r.completedAt,
          note: `"${r.title}" (Rs ${amount.toLocaleString('en-PK')} less ${FEE_PERCENT}% service fee)`,
          ...link,
        });
        if (tip) {
          const tipAt = new Date(r.completedAt.getTime() + 20 * MIN);
          entry(r.customer, { type: 'tip_sent', amount: -tip, at: tipAt, note: `Tip for "${r.title}"`, ...link });
          entry(r.assignedProvider, { type: 'tip_received', amount: tip, at: tipAt, note: `Tip from ${users[customerKey]?.name || 'a customer'}`, ...link });
        }
      }
    } else if (r.status === 'completed') {
      entry(r.assignedProvider, { type: 'commission', amount: -fee, at: r.completedAt, note: `${FEE_PERCENT}% service fee on cash job "${r.title}"`, ...link });
    }
  }

  /* Disputes: one waiting for the admin (escrow frozen), one already decided with a partial refund. */
  const disputes = [];
  const frozen = payments.find((p) => p.status === 'held' && keyOf.get(p.customer.toString()) !== 'c01');
  if (frozen) {
    const r = requestDocs.find((x) => x._id.equals(frozen.request));
    frozen.disputed = true;
    const openedAt = new Date(now - 5 * HOUR);
    r.timeline.push({ type: 'dispute_opened', by: r.customer, note: '', at: openedAt });
    disputes.push({
      request: r._id,
      payment: frozen._id,
      customer: r.customer,
      provider: r.assignedProvider,
      openedBy: r.customer,
      reason: 'no_show',
      description:
        'The provider confirmed the visit for this morning but did not arrive and stopped answering messages. I took the day off work for this and would like my money back.',
      comments: [
        {
          author: r.assignedProvider,
          role: 'provider',
          text: 'My motorbike broke down on the way and my phone battery died. I am sorry. I can come tomorrow morning at no extra charge.',
          createdAt: new Date(now - 3 * HOUR),
        },
        {
          author: r.customer,
          role: 'customer',
          text: 'I understand, but I had already arranged someone else by then. Please refund the payment.',
          createdAt: new Date(now - 2 * HOUR),
        },
      ],
      status: 'open',
      createdAt: openedAt,
      updatedAt: new Date(now - 2 * HOUR),
    });
  }
  const decided = payments.find(
    (p) => p.status === 'released' && p.amount >= 3000 && now - p.releasedAt.getTime() > 6 * DAY && keyOf.get(p.customer.toString()) !== 'c01'
  );
  if (decided) {
    const r = requestDocs.find((x) => x._id.equals(decided.request));
    const refund = Math.round((decided.amount * 0.3) / 50) * 50;
    const openedAt = new Date(decided.releasedAt.getTime() + 20 * HOUR);
    const resolvedAt = new Date(openedAt.getTime() + 26 * HOUR);
    decided.status = 'partially_refunded';
    decided.refundAmount = refund;
    decided.refundedAt = resolvedAt;
    r.paymentStatus = 'partially_refunded';
    r.timeline.push({ type: 'dispute_opened', by: r.customer, note: '', at: openedAt });
    r.timeline.push({ type: 'dispute_resolved', by: users.admin._id, note: 'a partial refund to the customer', at: resolvedAt });
    entry(r.customer, { type: 'dispute_refund', amount: refund, at: resolvedAt, note: `Dispute refund: "${r.title}"`, request: r._id, payment: decided._id });
    entry(r.assignedProvider, {
      type: 'dispute_clawback',
      amount: -refund,
      at: resolvedAt,
      note: `Dispute decision: "${r.title}"`,
      request: r._id,
      payment: decided._id,
    });
    disputes.push({
      request: r._id,
      payment: decided._id,
      customer: r.customer,
      provider: r.assignedProvider,
      openedBy: r.customer,
      reason: 'poor_quality',
      description:
        'The work looked fine on the day but the same fault came back within 24 hours. The provider says it is a different problem and wants to charge again.',
      comments: [
        {
          author: r.assignedProvider,
          role: 'provider',
          text: 'The original fault was repaired. The new issue is a worn part I pointed out during the visit and offered to replace.',
          createdAt: new Date(openedAt.getTime() + 4 * HOUR),
        },
        {
          author: users.admin._id,
          role: 'admin',
          text: 'Thank you both. We have read the chat history and looked at the photos.',
          createdAt: new Date(openedAt.getTime() + 22 * HOUR),
        },
      ],
      status: 'resolved',
      resolution: 'refund_partial',
      refundAmount: refund,
      resolutionNote: 'The repair was done, but the customer was not clearly told the related part would fail soon. A 30% refund is fair to both sides.',
      resolvedBy: users.admin._id,
      resolvedAt,
      createdAt: openedAt,
      updatedAt: resolvedAt,
    });
  }

  /* Withdrawals: providers who have earned take most of it out; the demo plumber has one waiting. */
  const payouts = [];
  const running = (id) => (ledgers.get(id) || []).reduce((n, e) => n + e.amount, 0);
  for (const [key, u] of Object.entries(users)) {
    if (u.role !== 'provider') continue;
    const id = u._id.toString();
    let balance = running(id);
    if (balance < 0) {
      // Commission from cash jobs was settled by adding money.
      const owed = Math.ceil(-balance / 500) * 500;
      entry(u._id, { type: 'topup', amount: owed, at: new Date(now - int(1, 4) * DAY), note: 'Added by jazzcash', reference: `SBX-${int(100000, 999999)}` });
      balance += owed;
    }
    const accountNumber = `03${int(10, 49)}${int(1000000, 9999999)}`;
    const account = {
      provider: u._id,
      method: pick(['jazzcash', 'easypaisa', 'bank']),
      accountTitle: u.name,
      accountNumber,
      accountLast4: accountNumber.slice(-4),
    };
    if (balance >= 8000) {
      const amount = Math.floor((balance * between(0.5, 0.7)) / 500) * 500;
      const requestedAt = new Date(now - int(6, 20) * DAY);
      const payout = {
        _id: new mongoose.Types.ObjectId(),
        ...account,
        amount,
        status: 'paid',
        reference: `TRX${int(10000000, 99999999)}`,
        processedBy: users.admin._id,
        processedAt: new Date(requestedAt.getTime() + int(3, 30) * HOUR),
        createdAt: requestedAt,
        updatedAt: requestedAt,
      };
      // Only money that had already been earned by then can have been withdrawn.
      const earnedBefore = (ledgers.get(id) || []).filter((e) => e.at <= requestedAt).reduce((n, e) => n + e.amount, 0);
      if (earnedBefore >= amount) {
        payouts.push(payout);
        entry(u._id, {
          type: 'payout',
          amount: -amount,
          at: requestedAt,
          note: `Withdrawal to ${account.method} ****${account.accountLast4}`,
          payout: payout._id,
        });
        balance -= amount;
      }
    }
    if (key === 'p01' && balance >= 2500) {
      const amount = 2000;
      const requestedAt = new Date(now - 90 * MIN);
      const payout = { _id: new mongoose.Types.ObjectId(), ...account, amount, status: 'requested', createdAt: requestedAt, updatedAt: requestedAt };
      payouts.push(payout);
      entry(u._id, {
        type: 'payout',
        amount: -amount,
        at: requestedAt,
        note: `Withdrawal to ${account.method} ****${account.accountLast4}`,
        payout: payout._id,
      });
    }
  }

  // The demo customer always has enough to pay for a new job from the wallet.
  const ayesha = users.c01;
  const short = 15_000 - running(ayesha._id.toString());
  if (short > 0)
    entry(ayesha._id, {
      type: 'topup',
      amount: Math.ceil(short / 1000) * 1000,
      at: new Date(now - 2 * HOUR),
      note: 'Added by card',
      reference: `SBX-${int(100000, 999999)}`,
    });

  /* Turn the ledgers into transactions with running balances, and wallets with the final balance. */
  const transactions = [];
  const wallets = [];
  for (const u of Object.values(users)) {
    if (u.role === 'admin') continue;
    const list = (ledgers.get(u._id.toString()) || []).sort((a, b) => a.at - b.at);
    let balance = 0;
    for (const e of list) {
      balance += e.amount;
      const { at, ...rest } = e;
      transactions.push({ _id: new mongoose.Types.ObjectId(), user: u._id, note: '', reference: '', ...rest, balanceAfter: balance, createdAt: at });
    }
    wallets.push({ user: u._id, balance, createdAt: u.createdAt, updatedAt: new Date() });
  }

  if (payments.length) await Payment.collection.insertMany(payments);
  if (transactions.length) await Transaction.collection.insertMany(transactions);
  if (wallets.length) await Wallet.collection.insertMany(wallets);
  if (payouts.length) await Payout.collection.insertMany(payouts);
  if (disputes.length) await Dispute.collection.insertMany(disputes.map((d) => build(Dispute, d)));
  await Setting.create({ key: 'invoiceSeq', value: invoiceSeq });

  await Promo.collection.insertMany(
    [
      { code: 'WELCOME10', description: '10% off your first job (up to Rs 500)', kind: 'percent', value: 10, maxDiscount: 500, firstJobOnly: true, used: 14 },
      { code: 'FIX200', description: 'Rs 200 off any job of Rs 2,000 or more', kind: 'fixed', value: 200, minAmount: 2000, usageLimit: 500, used: 61 },
      {
        code: 'EID2025',
        description: 'Eid offer: 15% off',
        kind: 'percent',
        value: 15,
        maxDiscount: 750,
        used: 132,
        expiresAt: new Date(now - 120 * DAY),
        active: false,
      },
    ].map((p) => build(Promo, { ...p, createdAt: new Date(now - 200 * DAY) }))
  );

  /* Per-user extras: referral codes, how providers rated each customer, saved providers and addresses. */
  const ratings = new Map();
  for (const r of requestDocs) {
    if (!r.customerRating?.rating) continue;
    const id = r.customer.toString();
    const cur = ratings.get(id) || { sum: 0, n: 0 };
    ratings.set(id, { sum: cur.sum + r.customerRating.rating, n: cur.n + 1 });
  }
  const codes = new Set();
  const ops = Object.values(users).map((u) => {
    let code = makeReferralCode(u.name);
    while (codes.has(code)) code = makeReferralCode(u.name);
    codes.add(code);
    const rating = ratings.get(u._id.toString());
    return {
      updateOne: {
        filter: { _id: u._id },
        update: {
          $set: {
            referralCode: code,
            ...(rating ? { customerRatingAvg: Math.round((rating.sum / rating.n) * 100) / 100, customerRatingCount: rating.n } : {}),
          },
        },
      },
    };
  });
  const hiredByAyesha = [...new Set(hired.filter((r) => r.customer.equals(ayesha._id)).map((r) => r.assignedProvider.toString()))].slice(0, 4);
  ops.push({
    updateOne: {
      filter: { _id: ayesha._id },
      update: {
        $set: {
          favorites: hiredByAyesha.map((id) => new mongoose.Types.ObjectId(id)),
          addresses: [
            {
              _id: new mongoose.Types.ObjectId(),
              label: 'Home',
              city: ayesha.city,
              area: ayesha.area,
              address: 'House 14, Street 12',
              lat: 33.6938,
              lng: 73.0652,
            },
            {
              _id: new mongoose.Types.ObjectId(),
              label: 'Office',
              city: 'Islamabad',
              area: 'Blue Area',
              address: 'Office 5, Floor 3, Jinnah Avenue',
              lat: 33.7104,
              lng: 73.0561,
            },
          ],
        },
      },
    },
  });
  // Two people joined with the demo customer's code; one has completed a first job.
  for (const [key, rewarded] of [
    ['c05', true],
    ['c07', false],
  ]) {
    if (users[key]) ops.push({ updateOne: { filter: { _id: users[key]._id }, update: { $set: { referredBy: ayesha._id, referralRewarded: rewarded } } } });
  }
  await User.bulkWrite(ops);

  await AuditLog.collection.insertMany(
    [
      { action: 'verifications.create', targetType: 'verifications', summary: 'decision: approve', hoursAgo: 70 },
      { action: 'payout.paid', targetType: 'payout', summary: 'Withdrawal sent by JazzCash', hoursAgo: 52 },
      { action: 'reviews.update', targetType: 'reviews', summary: 'hidden: true - abusive language', hoursAgo: 30 },
      { action: 'dispute.resolve', targetType: 'dispute', summary: 'refund_partial: a 30% refund is fair to both sides', hoursAgo: 26 },
      { action: 'settings.update', targetType: 'settings', summary: 'announcement', hoursAgo: 9 },
    ].map(({ hoursAgo, ...a }) => ({ actor: users.admin._id, actorName: users.admin.name, targetId: '', ...a, createdAt: new Date(now - hoursAgo * HOUR) }))
  );

  return { payments: payments.length, transactions: transactions.length, payouts: payouts.length, disputes: disputes.length };
}
