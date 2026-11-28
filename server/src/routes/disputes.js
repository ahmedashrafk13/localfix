import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { writeLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { Dispute } from '../models/index.js';
import { notify, notifyAdmins } from '../services/notify.js';
import { serializePayment } from '../services/payments.js';
import { assertObjectId, conflict, notFound, pageResult, paginate, sameId } from '../utils/http.js';
import { userSummary } from '../utils/serialize.js';

const router = Router();
router.use(requireAuth);

const POPULATE = [
  { path: 'request', select: 'title status' },
  { path: 'customer', select: 'name avatar role' },
  { path: 'provider', select: 'name avatar role' },
  { path: 'payment' },
];

export function serializeDispute(d, viewer, { detail = false } = {}) {
  const myRole = viewer.role === 'admin' ? 'admin' : sameId(d.customer, viewer._id) ? 'customer' : 'provider';
  return {
    id: d._id.toString(),
    request: d.request?._id ? { id: d.request._id.toString(), title: d.request.title, status: d.request.status } : { id: d.request?.toString() },
    customer: userSummary(d.customer),
    provider: userSummary(d.provider),
    openedBy: sameId(d.openedBy, d.customer) ? 'customer' : 'provider',
    myRole,
    reason: d.reason,
    description: d.description,
    status: d.status,
    resolution: d.resolution || null,
    refundAmount: d.refundAmount || 0,
    resolutionNote: d.resolutionNote || '',
    resolvedAt: d.resolvedAt || null,
    createdAt: d.createdAt,
    evidenceCount: (d.evidence || []).length,
    commentCount: (d.comments || []).length,
    ...(detail
      ? {
          // Evidence is private: it is streamed through an endpoint that checks who is asking.
          evidence: (d.evidence || []).map((_, i) => `/api/disputes/${d._id}/evidence/${i}`),
          comments: (d.comments || []).map((c) => ({
            id: c._id.toString(),
            role: c.role,
            text: c.text,
            mine: sameId(c.author, viewer._id),
            createdAt: c.createdAt,
          })),
          payment: d.payment?._id ? serializePayment(d.payment, viewer) : null,
        }
      : {}),
  };
}

async function loadDispute(req) {
  assertObjectId(req.params.id, 'Dispute');
  const d = await Dispute.findById(req.params.id).populate(POPULATE);
  const allowed = d && (req.user.role === 'admin' || sameId(d.customer, req.user._id) || sameId(d.provider, req.user._id));
  if (!allowed) throw notFound('Dispute not found.');
  return d;
}

/** The signed-in user's disputes, newest first. */
router.get('/', async (req, res) => {
  const filter = { $or: [{ customer: req.user._id }, { provider: req.user._id }] };
  const pg = paginate(req.query, { defaultLimit: 20 });
  const [docs, total] = await Promise.all([
    Dispute.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate(POPULATE),
    Dispute.countDocuments(filter),
  ]);
  res.json(
    pageResult(
      docs.map((d) => serializeDispute(d, req.user)),
      total,
      pg
    )
  );
});

router.get('/:id', async (req, res) => {
  const d = await loadDispute(req);
  res.json({ dispute: serializeDispute(d, req.user, { detail: true }) });
});

router.get('/:id/evidence/:index', async (req, res) => {
  const d = await loadDispute(req);
  const rel = d.evidence[Number(req.params.index)];
  if (!rel) throw notFound('File not found.');
  const file = path.resolve(env.PRIVATE_UPLOAD_DIR, rel);
  if (!file.startsWith(env.PRIVATE_UPLOAD_DIR) || !fs.existsSync(file)) throw notFound('File not found.');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type('image/webp');
  fs.createReadStream(file).pipe(res);
});

/** Both sides and the admin can add to the case until it is resolved. */
router.post('/:id/comments', writeLimiter, validate(z.object({ text: z.string().trim().min(2, 'Write a message.').max(1500) })), async (req, res) => {
  const d = await loadDispute(req);
  if (d.status !== 'open') throw conflict('This dispute has been resolved.');
  if (d.comments.length >= 100) throw conflict('This dispute has reached the message limit. Contact support.');
  const role = req.user.role === 'admin' ? 'admin' : sameId(d.customer, req.user._id) ? 'customer' : 'provider';
  d.comments.push({ author: req.user._id, role, text: req.body.text });
  await d.save();
  const others = [d.customer?._id, d.provider?._id].filter((id) => id && !sameId(id, req.user._id));
  await notify(others, {
    type: 'dispute',
    title: role === 'admin' ? 'LocalFix support replied to your dispute' : 'New message in your dispute',
    body: req.body.text.slice(0, 140),
    link: `/disputes/${d._id}`,
  });
  if (role !== 'admin')
    await notifyAdmins({
      type: 'dispute',
      title: 'New message in a dispute',
      body: `${req.user.name}: ${req.body.text.slice(0, 120)}`,
      link: '/admin/disputes',
    });
  res.status(201).json({ dispute: serializeDispute(d, req.user, { detail: true }) });
});

export default router;
