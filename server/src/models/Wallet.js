import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One wallet per user, in whole rupees. The balance only ever changes through services/wallet.js,
 * which writes a Transaction for every movement, so the ledger always adds up to the balance.
 * A provider's balance may go below zero (commission owed on a cash job); a customer's cannot.
 */
const walletSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    balance: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export const Wallet = mongoose.model('Wallet', walletSchema);

export const TRANSACTION_TYPES = [
  'topup',
  'escrow_hold',
  'escrow_refund',
  'earning',
  'commission',
  'payout',
  'payout_reversal',
  'tip_sent',
  'tip_received',
  'referral_bonus',
  'dispute_refund',
  'dispute_clawback',
  'adjustment',
];

const transactionSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: TRANSACTION_TYPES, required: true },
    // Signed: positive is money in, negative is money out.
    amount: { type: Number, required: true },
    balanceAfter: { type: Number, required: true },
    request: { type: Schema.Types.ObjectId, ref: 'ServiceRequest' },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment' },
    payout: { type: Schema.Types.ObjectId, ref: 'Payout' },
    note: { type: String, maxlength: 200, default: '' },
    reference: { type: String, maxlength: 60, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

transactionSchema.index({ user: 1, createdAt: -1 });
transactionSchema.index({ type: 1, createdAt: -1 });

export const Transaction = mongoose.model('Transaction', transactionSchema);
