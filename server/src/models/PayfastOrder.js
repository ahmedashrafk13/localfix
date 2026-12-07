import mongoose from 'mongoose';

/**
 * One PayFast (Pakistan) hosted-checkout attempt. The basket id is what PayFast echoes back on the
 * return URL and the IPN, so the amount and the owner are looked up here, never trusted from the
 * callback. Crediting itself is guarded by ProcessedEvent (`payfast:<basketId>`).
 */
const payfastOrderSchema = new mongoose.Schema(
  {
    basketId: { type: String, required: true, unique: true, maxlength: 40 },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true, min: 1 },
    method: { type: String, enum: ['card', 'jazzcash', 'easypaisa', 'bank'], default: 'card' },
    status: { type: String, enum: ['pending', 'paid', 'failed'], default: 'pending' },
    transactionId: { type: String, maxlength: 80, default: '' },
    errCode: { type: String, maxlength: 10, default: '' },
    errMessage: { type: String, maxlength: 300, default: '' },
  },
  { timestamps: true }
);

export const PayfastOrder = mongoose.model('PayfastOrder', payfastOrderSchema);
