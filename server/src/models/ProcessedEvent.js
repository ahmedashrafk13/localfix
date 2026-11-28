import mongoose from 'mongoose';

/**
 * Idempotency ledger for side effects triggered from outside (payment webhooks, provider callbacks).
 * Inserting the key is the lock: the unique index makes a second delivery of the same event fail
 * before any money moves.
 */
const processedEventSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, maxlength: 200 },
    kind: { type: String, required: true, maxlength: 60 },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    amount: Number,
  },
  { timestamps: true }
);

export const ProcessedEvent = mongoose.model('ProcessedEvent', processedEventSchema);
