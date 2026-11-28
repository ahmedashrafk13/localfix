import { Transaction, Wallet } from '../models/Wallet.js';
import { HttpError } from '../utils/http.js';

export async function getWallet(userId) {
  return Wallet.findOneAndUpdate({ user: userId }, { $setOnInsert: { user: userId } }, { upsert: true, new: true });
}

export async function getBalance(userId) {
  const wallet = await Wallet.findOne({ user: userId }).select('balance').lean();
  return wallet?.balance || 0;
}

/**
 * Moves money in or out of a wallet and records it in the ledger.
 * `amount` is signed. A debit is refused when it would overdraw the wallet unless `allowNegative`
 * is set (used only for commission and dispute claw-backs on a provider). The balance check and the
 * update are one atomic database operation, so two simultaneous payments cannot both spend the
 * same rupees.
 */
export async function move(userId, amount, type, { request, payment, payout, note = '', reference = '', allowNegative = false } = {}) {
  const value = Math.round(amount);
  if (!value) return null;
  await getWallet(userId);
  const filter = { user: userId };
  if (value < 0 && !allowNegative) filter.balance = { $gte: -value };
  const wallet = await Wallet.findOneAndUpdate(filter, { $inc: { balance: value } }, { new: true });
  if (!wallet) throw new HttpError(402, 'Your wallet balance is too low for this. Add money and try again.');
  return Transaction.create({ user: userId, type, amount: value, balanceAfter: wallet.balance, request, payment, payout, note, reference });
}

export function serializeTransaction(t) {
  return {
    id: t._id.toString(),
    type: t.type,
    amount: t.amount,
    balanceAfter: t.balanceAfter,
    note: t.note || '',
    reference: t.reference || '',
    request: t.request?._id ? { id: t.request._id.toString(), title: t.request.title } : t.request ? { id: t.request.toString() } : null,
    createdAt: t.createdAt,
  };
}
