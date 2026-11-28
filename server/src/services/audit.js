import { AuditLog } from '../models/Session.js';
import { log } from '../utils/logger.js';

/** Records an administrative action. Never throws: a logging problem must not fail the action. */
export function audit(req, action, { targetType = '', targetId = '', summary = '', meta } = {}) {
  req.audited = true;
  AuditLog.create({
    actor: req.user?._id,
    actorName: req.user?.name || '',
    action,
    targetType,
    targetId: targetId ? String(targetId) : '',
    summary: String(summary).slice(0, 300),
    meta,
  }).catch((err) => log('audit').error({ err: err.message }, 'audit write failed'));
}

const VERB = { POST: 'create', PATCH: 'update', PUT: 'update', DELETE: 'delete' };

/**
 * Safety net for the admin routers: every successful change an admin makes is logged, even when the
 * handler did not write a more specific entry itself. Reads are not logged.
 */
export function auditAdmin(req, res, next) {
  if (!VERB[req.method]) return next();
  res.on('finish', () => {
    if (req.audited || res.statusCode >= 400) return;
    // "/users/665f.../status" becomes "users.status"; the id goes into targetId.
    const parts = req.path.split('/').filter(Boolean);
    const id = parts.find((p) => /^[a-f\d]{24}$/i.test(p)) || '';
    const words = parts.filter((p) => p !== id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : typeof req.body?.note === 'string' ? req.body.note : '';
    const change = ['status', 'decision', 'hidden', 'active', 'published'].filter((k) => req.body?.[k] !== undefined).map((k) => `${k}: ${req.body[k]}`);
    audit(req, `${words.join('.') || 'admin'}.${VERB[req.method]}`, {
      targetType: words[0] || '',
      targetId: id,
      summary: [...change, reason].filter(Boolean).join(' - '),
    });
  });
  next();
}
