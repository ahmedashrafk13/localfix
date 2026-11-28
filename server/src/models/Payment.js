import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PAYMENT_METHODS = ['wallet', 'cash'];
// wallet: held -> released | refunded | partially_refunded.  cash: cash_due -> cash_paid | cancelled.
export const PAYMENT_STATUSES = ['held', 'released', 'refunded', 'partially_refunded', 'cash_due', 'cash_paid', 'cancelled'];

/**
 * The money side of one hired job. With "wallet" the customer's money is held in escrow by the
 * platform until the customer confirms the job is complete; with "cash" the customer pays the
 * provider in person and the platform only records it and charges its commission.
 */
const paymentSchema = new Schema(
  {
    request: { type: Schema.Types.ObjectId, ref: 'ServiceRequest', required: true, unique: true },
    offer: { type: Schema.Types.ObjectId, ref: 'Offer', required: true },
    customer: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    status: { type: String, enum: PAYMENT_STATUSES, required: true, index: true },
    amount: { type: Number, required: true, min: 0 }, // the agreed price
    discount: { type: Number, default: 0 }, // paid by the platform (promo code)
    promoCode: { type: String, default: '' },
    feePercent: { type: Number, required: true },
    fee: { type: Number, required: true }, // platform commission, taken from the provider's side
    refundAmount: { type: Number, default: 0 },
    tip: { type: Number, default: 0 },
    disputed: { type: Boolean, default: false },
    invoiceNo: { type: String, required: true, unique: true },
    heldAt: Date,
    releasedAt: Date,
    refundedAt: Date,
  },
  { timestamps: true }
);

export const Payment = mongoose.model('Payment', paymentSchema);

export const PAYOUT_METHODS = ['bank', 'jazzcash', 'easypaisa'];
export const PAYOUT_STATUSES = ['requested', 'paid', 'rejected'];

/** A provider's request to withdraw earnings. The amount leaves the wallet when requested. */
const payoutSchema = new Schema(
  {
    provider: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amount: { type: Number, required: true, min: 1 },
    method: { type: String, enum: PAYOUT_METHODS, required: true },
    accountTitle: { type: String, required: true, trim: true, maxlength: 80 },
    // Only the last four characters are kept readable; the full number is for the admin paying out.
    accountNumber: { type: String, required: true, trim: true, maxlength: 34, select: false },
    accountLast4: { type: String, required: true },
    status: { type: String, enum: PAYOUT_STATUSES, default: 'requested', index: true },
    note: { type: String, maxlength: 300, default: '' },
    reference: { type: String, maxlength: 60, default: '' },
    processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    processedAt: Date,
  },
  { timestamps: true }
);

export const Payout = mongoose.model('Payout', payoutSchema);

const promoSchema = new Schema(
  {
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, minlength: 3, maxlength: 20 },
    description: { type: String, trim: true, maxlength: 140, default: '' },
    kind: { type: String, enum: ['percent', 'fixed'], required: true },
    value: { type: Number, required: true, min: 1 },
    maxDiscount: { type: Number, min: 0 }, // cap for percent codes
    minAmount: { type: Number, default: 0 },
    usageLimit: { type: Number, min: 1 },
    used: { type: Number, default: 0 },
    firstJobOnly: { type: Boolean, default: false },
    expiresAt: Date,
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Promo = mongoose.model('Promo', promoSchema);
