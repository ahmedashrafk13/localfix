import mongoose from 'mongoose';

const { Schema } = mongoose;

export const DISPUTE_REASONS = ['not_completed', 'poor_quality', 'overcharged', 'no_show', 'damage', 'payment', 'behaviour', 'other'];
export const DISPUTE_RESOLUTIONS = ['refund_full', 'refund_partial', 'release', 'no_action'];

const commentSchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: 'User' },
    role: { type: String, enum: ['customer', 'provider', 'admin'], required: true },
    text: { type: String, required: true, trim: true, maxlength: 1500 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

/**
 * A formal complaint about a hired job. While it is open the escrow payment is frozen; an admin
 * resolves it by refunding the customer (fully or partly), releasing the money or taking no action.
 */
const disputeSchema = new Schema(
  {
    request: { type: Schema.Types.ObjectId, ref: 'ServiceRequest', required: true, index: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment' },
    customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    openedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, enum: DISPUTE_REASONS, required: true },
    description: { type: String, required: true, trim: true, minlength: 20, maxlength: 2000 },
    evidence: { type: [String], default: [] },
    comments: { type: [commentSchema], default: [] },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', index: true },
    resolution: { type: String, enum: DISPUTE_RESOLUTIONS },
    refundAmount: { type: Number, default: 0 },
    resolutionNote: { type: String, maxlength: 1000, default: '' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: Date,
  },
  { timestamps: true }
);

export const Dispute = mongoose.model('Dispute', disputeSchema);
