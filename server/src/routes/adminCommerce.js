// Admin tools for money and governance: finance overview, withdrawals, disputes, promo codes,
// platform settings, the audit log and CSV exports.
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { AuditLog, Dispute, Payment, Payout, Promo, ServiceRequest, Transaction, User, Wallet } from '../models/index.js';
import { DISPUTE_RESOLUTIONS } from '../models/Dispute.js';
import { audit, auditAdmin } from '../services/audit.js';
import { formatPKR, systemNote } from '../services/marketplace.js';
import { notify } from '../services/notify.js';
import { resolveDisputeMoney } from '../services/payments.js';
import { getSettings, updateSettings } from '../services/settings.js';
import { move, serializeTransaction } from '../services/wallet.js';
import { assertObjectId, badRequest, conflict, dayKey, escapeRegex, notFound, pageResult, paginate } from '../utils/http.js';
import { serializeDispute } from './disputes.js';
import { serializePayout } from './wallet.js';

const router = Router();
router.use(requireRole('admin'));
router.use(auditAdmin);

/* ---------- Finance overview ---------- */

router.get('/finance', async (req, res) => {
  const days = Array.from({ length: 14 }, (_, i) => dayKey(new Date(Date.now() - (13 - i) * 86_400_000)));
  const since = new Date(`${days[0]}T00:00:00.000Z`);
  const settled = { status: { $in: ['released', 'cash_paid', 'partially_refunded'] } };

  const [totals, byMethod, escrow, liabilities, pendingPayouts, paidOut, daily, topEarners, openDisputes] = await Promise.all([
    Payment.aggregate([
      { $match: settled },
      { $group: { _id: null, gmv: { $sum: '$amount' }, fees: { $sum: '$fee' }, discounts: { $sum: '$discount' }, tips: { $sum: '$tip' }, jobs: { $sum: 1 } } },
    ]),
    Payment.aggregate([{ $match: settled }, { $group: { _id: '$method', amount: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Payment.aggregate([{ $match: { status: 'held' } }, { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Wallet.aggregate([
      {
        $group: {
          _id: null,
          positive: { $sum: { $cond: [{ $gt: ['$balance', 0] }, '$balance', 0] } },
          owed: { $sum: { $cond: [{ $lt: ['$balance', 0] }, '$balance', 0] } },
        },
      },
    ]),
    Payout.aggregate([{ $match: { status: 'requested' } }, { $group: { _id: null, total: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Payout.aggregate([{ $match: { status: 'paid' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
    Payment.aggregate([
      { $match: { ...settled, releasedAt: { $gte: since } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$releasedAt' } }, gmv: { $sum: '$amount' }, fees: { $sum: '$fee' } } },
    ]),
    Transaction.aggregate([
      { $match: { type: 'earning' } },
      { $group: { _id: '$user', total: { $sum: '$amount' }, jobs: { $sum: 1 } } },
      { $sort: { total: -1 } },
      { $limit: 5 },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } },
      { $unwind: '$u' },
    ]),
    Dispute.countDocuments({ status: 'open' }),
  ]);

  const t = totals[0] || { gmv: 0, fees: 0, discounts: 0, tips: 0, jobs: 0 };
  const dailyMap = new Map(daily.map((d) => [d._id, d]));
  const settings = await getSettings();
  res.json({
    commissionPercent: settings.commissionPercent,
    gmv: t.gmv,
    jobsPaid: t.jobs,
    commission: t.fees,
    promoCost: t.discounts,
    netRevenue: t.fees - t.discounts,
    tips: t.tips,
    averageJob: t.jobs ? Math.round(t.gmv / t.jobs) : 0,
    byMethod: Object.fromEntries(byMethod.map((m) => [m._id, { amount: m.amount, jobs: m.n }])),
    escrowHeld: { amount: escrow[0]?.total || 0, jobs: escrow[0]?.n || 0 },
    walletBalances: liabilities[0]?.positive || 0,
    commissionOwed: Math.abs(liabilities[0]?.owed || 0),
    pendingPayouts: { amount: pendingPayouts[0]?.total || 0, count: pendingPayouts[0]?.n || 0 },
    paidOut: paidOut[0]?.total || 0,
    openDisputes,
    daily: days.map((day) => ({ day, gmv: dailyMap.get(day)?.gmv || 0, commission: dailyMap.get(day)?.fees || 0 })),
    topEarners: topEarners.map((e) => ({ id: e._id.toString(), name: e.u.name, avatar: e.u.avatar || '', total: e.total, jobs: e.jobs })),
  });
});

router.get('/transactions', async (req, res) => {
  const filter = {};
  if (typeof req.query.type === 'string' && req.query.type) filter.type = req.query.type;
  if (typeof req.query.user === 'string' && /^[a-f\d]{24}$/i.test(req.query.user)) filter.user = req.query.user;
  const pg = paginate(req.query, { defaultLimit: 25 });
  const [docs, total] = await Promise.all([
    Transaction.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate('user', 'name avatar role').populate('request', 'title').lean(),
    Transaction.countDocuments(filter),
  ]);
  res.json(
    pageResult(
      docs.map((d) => ({
        ...serializeTransaction(d),
        user: d.user ? { id: d.user._id.toString(), name: d.user.name, avatar: d.user.avatar || '', role: d.user.role } : null,
      })),
      total,
      pg
    )
  );
});

/** Manual correction of a wallet (goodwill credit, fixing a mistake). Always audited. */
router.post(
  '/wallets/:userId/adjust',
  validate(
    z.object({
      amount: z.coerce
        .number()
        .int()
        .min(-1_000_000)
        .max(1_000_000)
        .refine((n) => n !== 0, 'Enter an amount.'),
      note: z.string().trim().min(5, 'Say why, for the audit log.').max(200),
    })
  ),
  async (req, res) => {
    assertObjectId(req.params.userId, 'User');
    const user = await User.findById(req.params.userId).select('name role');
    if (!user || user.role === 'admin') throw notFound('User not found.');
    const tx = await move(user._id, req.body.amount, 'adjustment', { note: req.body.note, allowNegative: true });
    audit(req, 'wallet.adjust', { targetType: 'user', targetId: user._id, summary: `${formatPKR(req.body.amount)} for ${user.name}: ${req.body.note}` });
    await notify(user._id, {
      type: 'payment',
      title: `Wallet ${req.body.amount > 0 ? 'credit' : 'correction'}: ${formatPKR(Math.abs(req.body.amount))}`,
      body: req.body.note,
      link: '/wallet',
    });
    res.status(201).json({ transaction: serializeTransaction(tx), balance: tx.balanceAfter });
  }
);

/* ---------- Withdrawals ---------- */

router.get('/payouts', async (req, res) => {
  const status = ['requested', 'paid', 'rejected'].includes(req.query.status) ? req.query.status : null;
  const filter = status ? { status } : {};
  const pg = paginate(req.query, { defaultLimit: 20 });
  const [docs, total] = await Promise.all([
    Payout.find(filter).sort({ status: -1, createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate('provider', 'name avatar email'),
    Payout.countDocuments(filter),
  ]);
  res.json(
    pageResult(
      docs.map((p) => serializePayout(p, { admin: true })),
      total,
      pg
    )
  );
});

/** The full account number is shown only on request, and every look is recorded in the audit log. */
router.get('/payouts/:id/account', async (req, res) => {
  assertObjectId(req.params.id, 'Withdrawal');
  const payout = await Payout.findById(req.params.id).select('+accountNumber');
  if (!payout) throw notFound('Withdrawal not found.');
  audit(req, 'payout.view_account', {
    targetType: 'payout',
    targetId: payout._id,
    summary: `Viewed the account number for a ${formatPKR(payout.amount)} withdrawal`,
  });
  res.json({ accountNumber: payout.accountNumber, accountTitle: payout.accountTitle, method: payout.method });
});

const payoutDecision = z.object({
  status: z.enum(['paid', 'rejected']),
  reference: z.string().trim().max(60).optional().default(''),
  note: z.string().trim().max(300).optional().default(''),
});

router.patch('/payouts/:id', validate(payoutDecision), async (req, res) => {
  assertObjectId(req.params.id, 'Withdrawal');
  const { status, reference, note } = req.body;
  if (status === 'rejected' && !note) throw badRequest('Tell the provider why the withdrawal was rejected.', { note: 'Give a reason.' });
  // The status guard makes a double click harmless: only the first decision changes anything.
  const payout = await Payout.findOneAndUpdate(
    { _id: req.params.id, status: 'requested' },
    { $set: { status, reference, note, processedBy: req.user._id, processedAt: new Date() } },
    { new: true }
  ).populate('provider', 'name avatar email');
  if (!payout) throw conflict('This withdrawal has already been processed.');
  if (status === 'rejected') {
    await move(payout.provider._id, payout.amount, 'payout_reversal', { payout: payout._id, note: `Withdrawal rejected: ${note}` });
  }
  audit(req, `payout.${status}`, {
    targetType: 'payout',
    targetId: payout._id,
    summary: `${formatPKR(payout.amount)} to ${payout.provider.name}${reference ? ` (ref ${reference})` : ''}`,
  });
  await notify(payout.provider._id, {
    type: 'payout',
    title: status === 'paid' ? `${formatPKR(payout.amount)} sent to your account` : 'Withdrawal rejected',
    body:
      status === 'paid'
        ? `Paid to ${payout.method} ****${payout.accountLast4}.${reference ? ` Reference ${reference}.` : ''}`
        : `${note} The money is back in your wallet.`,
    link: '/wallet',
  });
  res.json({ payout: serializePayout(payout, { admin: true }) });
});

/* ---------- Disputes ---------- */

const DISPUTE_POPULATE = [
  { path: 'request', select: 'title status' },
  { path: 'customer', select: 'name avatar role' },
  { path: 'provider', select: 'name avatar role' },
  { path: 'payment' },
];

router.get('/disputes', async (req, res) => {
  const status = ['open', 'resolved'].includes(req.query.status) ? req.query.status : null;
  const filter = status ? { status } : {};
  const pg = paginate(req.query, { defaultLimit: 20 });
  const [docs, total, open] = await Promise.all([
    Dispute.find(filter).sort({ status: 1, createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate(DISPUTE_POPULATE),
    Dispute.countDocuments(filter),
    Dispute.countDocuments({ status: 'open' }),
  ]);
  res.json({
    ...pageResult(
      docs.map((d) => serializeDispute(d, req.user, { detail: true })),
      total,
      pg
    ),
    open,
  });
});

const resolveSchema = z.object({
  resolution: z.enum(DISPUTE_RESOLUTIONS),
  refundAmount: z.coerce.number().int().min(1).max(5_000_000).optional(),
  note: z.string().trim().min(10, 'Explain the decision to both sides (at least 10 characters).').max(1000),
});

const RESOLUTION_TEXT = {
  refund_full: 'a full refund to the customer',
  refund_partial: 'a partial refund to the customer',
  release: 'the payment going to the provider',
  no_action: 'no change to the payment',
};

router.post('/disputes/:id/resolve', validate(resolveSchema), async (req, res) => {
  assertObjectId(req.params.id, 'Dispute');
  const { resolution, note } = req.body;
  if (resolution === 'refund_partial' && !req.body.refundAmount) throw badRequest('Enter the amount to refund.', { refundAmount: 'Enter an amount.' });
  const dispute = await Dispute.findOneAndUpdate(
    { _id: req.params.id, status: 'open' },
    { $set: { status: 'resolved', resolution, resolutionNote: note, resolvedBy: req.user._id, resolvedAt: new Date() } },
    { new: true }
  );
  if (!dispute) throw conflict('This dispute has already been resolved.');

  const request = await ServiceRequest.findById(dispute.request);
  const payment = dispute.payment ? await Payment.findById(dispute.payment) : null;
  const refunded = request ? await resolveDisputeMoney(payment, request, resolution, req.body.refundAmount) : 0;
  dispute.refundAmount = refunded;
  await dispute.save();
  if (request) {
    request.timeline.push({ type: 'dispute_resolved', by: req.user._id, note: RESOLUTION_TEXT[resolution] });
    await request.save();
    await systemNote(request._id, dispute.provider, `The dispute was resolved by LocalFix with ${RESOLUTION_TEXT[resolution]}.`);
  }
  audit(req, 'dispute.resolve', {
    targetType: 'dispute',
    targetId: dispute._id,
    summary: `${resolution}${refunded ? ` (${formatPKR(refunded)} refunded)` : ''}: ${note.slice(0, 120)}`,
  });
  await notify([dispute.customer, dispute.provider], {
    type: 'dispute',
    title: 'Your dispute has been resolved',
    body: `Decision: ${RESOLUTION_TEXT[resolution]}${refunded ? ` (${formatPKR(refunded)})` : ''}. ${note.slice(0, 200)}`,
    link: `/disputes/${dispute._id}`,
  });
  const full = await Dispute.findById(dispute._id).populate(DISPUTE_POPULATE);
  res.json({ dispute: serializeDispute(full, req.user, { detail: true }) });
});

/* ---------- Promo codes ---------- */

const serializePromo = (p) => ({
  id: p._id.toString(),
  code: p.code,
  description: p.description,
  kind: p.kind,
  value: p.value,
  maxDiscount: p.maxDiscount ?? null,
  minAmount: p.minAmount || 0,
  usageLimit: p.usageLimit ?? null,
  used: p.used || 0,
  firstJobOnly: Boolean(p.firstJobOnly),
  expiresAt: p.expiresAt || null,
  active: p.active,
  createdAt: p.createdAt,
});

const promoSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{3,20}$/, 'Use 3 to 20 letters and numbers.'),
    description: z.string().trim().max(140).optional().default(''),
    kind: z.enum(['percent', 'fixed']),
    value: z.coerce.number().int().min(1),
    maxDiscount: z.coerce.number().int().min(1).nullable().optional(),
    minAmount: z.coerce.number().int().min(0).optional().default(0),
    usageLimit: z.coerce.number().int().min(1).nullable().optional(),
    firstJobOnly: z.boolean().optional().default(false),
    expiresAt: z.coerce.date().nullable().optional(),
    active: z.boolean().optional().default(true),
  })
  .refine((d) => d.kind !== 'percent' || d.value <= 100, { message: 'A percentage cannot be more than 100.', path: ['value'] });

router.get('/promos', async (req, res) => {
  const promos = await Promo.find().sort({ createdAt: -1 }).limit(200).lean();
  res.json({ items: promos.map(serializePromo) });
});

router.post('/promos', validate(promoSchema), async (req, res) => {
  if (await Promo.exists({ code: req.body.code })) throw conflict('A promo code with this name already exists.');
  const d = req.body;
  const promo = await Promo.create({
    ...d,
    maxDiscount: d.maxDiscount ?? undefined,
    usageLimit: d.usageLimit ?? undefined,
    expiresAt: d.expiresAt ?? undefined,
  });
  res.status(201).json({ promo: serializePromo(promo) });
});

router.patch(
  '/promos/:id',
  validate(
    z.object({
      active: z.boolean().optional(),
      description: z.string().trim().max(140).optional(),
      usageLimit: z.coerce.number().int().min(1).nullable().optional(),
      expiresAt: z.coerce.date().nullable().optional(),
    })
  ),
  async (req, res) => {
    assertObjectId(req.params.id, 'Promo code');
    const promo = await Promo.findById(req.params.id);
    if (!promo) throw notFound('Promo code not found.');
    for (const key of ['active', 'description']) if (req.body[key] !== undefined) promo[key] = req.body[key];
    for (const key of ['usageLimit', 'expiresAt']) if (req.body[key] !== undefined) promo[key] = req.body[key] ?? undefined;
    await promo.save();
    res.json({ promo: serializePromo(promo) });
  }
);

router.delete('/promos/:id', async (req, res) => {
  assertObjectId(req.params.id, 'Promo code');
  const promo = await Promo.findById(req.params.id);
  if (!promo) throw notFound('Promo code not found.');
  // A used code is kept (switched off) so past invoices still make sense.
  if (promo.used > 0) {
    promo.active = false;
    await promo.save();
    return res.json({ ok: true, deactivated: true });
  }
  await promo.deleteOne();
  res.json({ ok: true });
});

/* ---------- Platform settings ---------- */

const settingsSchema = z.object({
  commissionPercent: z.coerce.number().min(0).max(30).optional(),
  minPayout: z.coerce.number().int().min(100).max(100_000).optional(),
  referralBonus: z.coerce.number().int().min(0).max(5000).optional(),
  maxTopup: z.coerce.number().int().min(1000).max(1_000_000).optional(),
  announcement: z
    .object({ active: z.boolean().optional(), text: z.string().trim().max(200).optional(), tone: z.enum(['info', 'success', 'warning']).optional() })
    .optional(),
});

router.get('/settings', async (req, res) => {
  res.json({ settings: await getSettings() });
});

router.put('/settings', validate(settingsSchema), async (req, res) => {
  const settings = await updateSettings(req.body);
  audit(req, 'settings.update', { targetType: 'settings', summary: Object.keys(req.body).join(', '), meta: req.body });
  res.json({ settings });
});

/* ---------- Audit log ---------- */

router.get('/audit', async (req, res) => {
  const filter = {};
  if (typeof req.query.q === 'string' && req.query.q.trim()) {
    const rx = new RegExp(escapeRegex(req.query.q.trim().slice(0, 60)), 'i');
    filter.$or = [{ action: rx }, { summary: rx }, { actorName: rx }];
  }
  const pg = paginate(req.query, { defaultLimit: 30 });
  const [docs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).lean(),
    AuditLog.countDocuments(filter),
  ]);
  res.json(
    pageResult(
      docs.map((a) => ({
        id: a._id.toString(),
        actor: a.actorName || 'System',
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        summary: a.summary,
        createdAt: a.createdAt,
      })),
      total,
      pg
    )
  );
});

/* ---------- CSV exports ---------- */

function csv(rows) {
  const BOM = String.fromCharCode(0xfeff);
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
    // Spreadsheet programs run cells that start with these characters as formulas.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // Leading byte-order mark so Excel opens the UTF-8 file with the right encoding (Urdu names).
  return BOM + `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

const EXPORTS = {
  users: async () => {
    const users = await User.find()
      .sort({ createdAt: -1 })
      .limit(5000)
      .select('name email phone role status city area emailVerified createdAt provider.verification.status provider.ratingAvg provider.jobsCompleted')
      .lean();
    return [
      ['Name', 'Email', 'Phone', 'Role', 'Status', 'City', 'Area', 'Email verified', 'Provider verification', 'Rating', 'Jobs completed', 'Joined'],
      ...users.map((u) => [
        u.name,
        u.email,
        u.phone,
        u.role,
        u.status,
        u.city,
        u.area,
        u.emailVerified ? 'yes' : 'no',
        u.provider?.verification?.status || '',
        u.provider?.ratingAvg || '',
        u.provider?.jobsCompleted || '',
        u.createdAt,
      ]),
    ];
  },
  payments: async () => {
    const payments = await Payment.find().sort({ createdAt: -1 }).limit(5000).populate('customer provider', 'name').populate('request', 'title').lean();
    return [
      ['Invoice', 'Job', 'Customer', 'Provider', 'Method', 'Status', 'Amount', 'Discount', 'Commission', 'Tip', 'Refunded', 'Created'],
      ...payments.map((p) => [
        p.invoiceNo,
        p.request?.title || '',
        p.customer?.name || '',
        p.provider?.name || '',
        p.method,
        p.status,
        p.amount,
        p.discount,
        p.fee,
        p.tip,
        p.refundAmount,
        p.createdAt,
      ]),
    ];
  },
  transactions: async () => {
    const txs = await Transaction.find().sort({ createdAt: -1 }).limit(10_000).populate('user', 'name email').lean();
    return [
      ['Date', 'User', 'Email', 'Type', 'Amount', 'Balance after', 'Note', 'Reference'],
      ...txs.map((t) => [t.createdAt, t.user?.name || '', t.user?.email || '', t.type, t.amount, t.balanceAfter, t.note, t.reference]),
    ];
  },
  requests: async () => {
    const requests = await ServiceRequest.find()
      .sort({ createdAt: -1 })
      .limit(5000)
      .populate('category', 'name')
      .populate('customer assignedProvider', 'name')
      .lean();
    return [
      ['Title', 'Category', 'Customer', 'Provider', 'City', 'Area', 'Urgency', 'Status', 'Offers', 'Payment', 'Posted', 'Completed'],
      ...requests.map((r) => [
        r.title,
        r.category?.name || '',
        r.customer?.name || '',
        r.assignedProvider?.name || '',
        r.location.city,
        r.location.area,
        r.urgency,
        r.status,
        r.offerCount,
        r.paymentStatus,
        r.createdAt,
        r.completedAt || '',
      ]),
    ];
  },
};

router.get('/export/:kind', async (req, res) => {
  const build = EXPORTS[req.params.kind];
  if (!build) throw notFound('Unknown export.');
  const rows = await build();
  audit(req, 'export.download', { targetType: req.params.kind, summary: `${rows.length - 1} rows of ${req.params.kind}` });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="localfix-${req.params.kind}-${dayKey()}.csv"`);
  res.send(csv(rows));
});

export default router;
