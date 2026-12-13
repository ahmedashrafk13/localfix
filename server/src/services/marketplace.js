import mongoose from 'mongoose';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { Offer } from '../models/Offer.js';
import { Review } from '../models/Review.js';
import { ServiceRequest } from '../models/ServiceRequest.js';
import { User } from '../models/User.js';
import { emitToUser } from '../socket/index.js';
import { serializeMessage } from '../utils/serialize.js';

/**
 * Claims a request status change as one atomic update: it succeeds only if the request is still in
 * the status this handler checked. Two racing actions (complete + cancel, a double click) cannot both
 * pass, so the second gets a 409 instead of acting on stale state. Returns true when claimed.
 */
export async function claimRequestStatus(request, to) {
  const res = await ServiceRequest.updateOne({ _id: request._id, status: request.status }, { $set: { status: to } });
  return res.modifiedCount === 1;
}

/** Keeps the denormalised offer counters on a request in sync with its live (pending/accepted) offers. */
export async function refreshOfferStats(requestId) {
  const [stats] = await Offer.aggregate([
    { $match: { request: new mongoose.Types.ObjectId(String(requestId)), status: { $in: ['pending', 'accepted'] } } },
    { $group: { _id: null, count: { $sum: 1 }, lowest: { $min: '$price' } } },
  ]);
  const first = await Offer.findOne({ request: requestId }).sort({ createdAt: 1 }).select('createdAt').lean();
  await ServiceRequest.updateOne(
    { _id: requestId },
    {
      $set: {
        offerCount: stats?.count || 0,
        ...(stats?.lowest !== undefined ? { lowestOffer: stats.lowest } : {}),
        ...(first ? { firstOfferAt: first.createdAt } : {}),
      },
      ...(stats ? {} : { $unset: { lowestOffer: 1 } }),
    }
  );
}

/** Recomputes a provider's average rating from visible reviews. */
export async function refreshProviderRating(providerId) {
  const [stats] = await Review.aggregate([
    { $match: { provider: new mongoose.Types.ObjectId(String(providerId)), hidden: false } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await User.updateOne(
    { _id: providerId },
    { $set: { 'provider.ratingAvg': stats ? Math.round(stats.avg * 100) / 100 : 0, 'provider.ratingCount': stats?.count || 0 } }
  );
}

/** Median minutes between a request being posted and this provider's offer, over their last 30 offers. */
export async function refreshResponseTime(providerId) {
  const offers = await Offer.find({ provider: providerId })
    .sort({ createdAt: -1 })
    .limit(30)
    .select('createdAt request')
    .populate('request', 'createdAt')
    .lean();
  const mins = offers
    .filter((o) => o.request)
    .map((o) => (new Date(o.createdAt) - new Date(o.request.createdAt)) / 60_000)
    .filter((m) => m >= 0)
    .sort((a, b) => a - b);
  if (!mins.length) return;
  await User.updateOne({ _id: providerId }, { $set: { 'provider.responseMins': Math.max(1, Math.round(mins[Math.floor(mins.length / 2)])) } });
}

export async function refreshJobsCompleted(providerId) {
  const count = await ServiceRequest.countDocuments({ assignedProvider: providerId, status: 'completed' });
  await User.updateOne({ _id: providerId }, { $set: { 'provider.jobsCompleted': count } });
}

/**
 * Adds a message to a conversation, updates unread counters and pushes it to both participants.
 * kind "system" is used for automatic notes such as "Offer updated to Rs 4,500".
 */
export async function postMessage(conversation, { sender = null, text = '', kind = 'text', images = [] }) {
  const msg = await Message.create({ conversation: conversation._id, sender, text, kind, images });
  const preview = text || (images.length === 1 ? 'Sent a photo' : `Sent ${images.length} photos`);
  const senderIsCustomer = sender && conversation.customer.toString() === sender.toString();
  const senderIsProvider = sender && conversation.provider.toString() === sender.toString();
  const inc = {};
  if (!senderIsCustomer) inc.unreadCustomer = 1;
  if (!senderIsProvider) inc.unreadProvider = 1;
  const updated = await Conversation.findByIdAndUpdate(
    conversation._id,
    { $set: { lastMessage: { text: preview.slice(0, 160), sender, at: msg.createdAt } }, $inc: inc },
    { new: true }
  ).lean();
  const payload = {
    message: serializeMessage(msg),
    conversation: {
      id: updated._id.toString(),
      lastMessage: { text: updated.lastMessage.text, sender: sender ? sender.toString() : null, at: updated.lastMessage.at },
      unreadCustomer: updated.unreadCustomer,
      unreadProvider: updated.unreadProvider,
    },
  };
  emitToUser(conversation.customer, 'message:new', payload);
  emitToUser(conversation.provider, 'message:new', payload);
  return { msg, conversation: updated };
}

/** Posts a system note into the conversation between a request's customer and a provider, if one exists. */
export async function systemNote(requestId, providerId, text) {
  const conv = await Conversation.findOne({ request: requestId, provider: providerId });
  if (conv) await postMessage(conv, { text, kind: 'system' });
}

export function formatPKR(amount) {
  return `Rs ${Math.round(amount).toLocaleString('en-PK')}`;
}

export function formatEta(mins) {
  if (mins < 60) return `${mins} min`;
  if (mins < 60 * 24) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.round(mins / (60 * 24));
  return `${d} day${d === 1 ? '' : 's'}`;
}
