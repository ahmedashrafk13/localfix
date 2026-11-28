import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One signed-in device. The session id is inside the signed cookie, so a user can see where they
 * are logged in and sign a single device out without changing their password.
 */
const sessionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    device: { type: String, maxlength: 80, default: 'Unknown device' },
    // Network prefix only (for example 203.0.113.x), enough to recognise a place without storing a full address.
    ipHint: { type: String, maxlength: 40, default: '' },
    method: { type: String, enum: ['password', 'google', 'two_factor', 'signup', 'reset'], default: 'password' },
    lastSeenAt: { type: Date, default: Date.now },
    revokedAt: Date,
    // Sessions are removed 30 days after their last use.
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export const Session = mongoose.model('Session', sessionSchema);

/** A record of every administrative action, for accountability. Kept for one year. */
const auditSchema = new Schema(
  {
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    actorName: { type: String, maxlength: 80, default: '' },
    action: { type: String, required: true, maxlength: 60, index: true },
    targetType: { type: String, maxlength: 40, default: '' },
    targetId: { type: String, maxlength: 40, default: '' },
    summary: { type: String, maxlength: 300, default: '' },
    meta: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

auditSchema.index({ createdAt: -1 });
auditSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 86_400 });

export const AuditLog = mongoose.model('AuditLog', auditSchema);
