import { env } from '../config/env.js';
import { AnalyticsEvent } from '../models/AnalyticsEvent.js';
import { Notification } from '../models/Notification.js';
import { User } from '../models/User.js';
import { emitToUser } from '../socket/index.js';
import { dayKey } from '../utils/http.js';
import { notificationEmail, sendMail } from '../utils/mailer.js';
import { serializeNotification } from '../utils/serialize.js';
import { sendPush } from './push.js';
import { log } from '../utils/logger.js';

/**
 * Stores an in-app notification for each user, pushes it over the socket immediately and, for
 * users who are not connected, sends it as a Web Push notification to their registered browsers.
 * Failures are logged, never thrown: a notification problem must not break the main action.
 */
const GROUP_OF = {
  new_request: 'offers',
  new_offer: 'offers',
  offer_updated: 'offers',
  offer_withdrawn: 'offers',
  offer_accepted: 'offers',
  offer_rejected: 'offers',
  invite: 'offers',
  message: 'messages',
  request_cancelled: 'jobs',
  job_done: 'jobs',
  job_completed: 'jobs',
  job_progress: 'jobs',
  schedule: 'jobs',
  review: 'jobs',
  dispute: 'jobs',
  payment: 'payments',
  payout: 'payments',
  referral: 'payments',
};

/** Which preference group a notification type belongs to. Anything unlisted is an account notice. */
export function notificationGroup(type) {
  return GROUP_OF[type] || 'account';
}

export async function notify(userIds, { type = 'system', title, body = '', link = '' }) {
  const ids = [...new Set((Array.isArray(userIds) ? userIds : [userIds]).filter(Boolean).map(String))];
  if (!ids.length) return;
  try {
    const docs = await Notification.insertMany(ids.map((user) => ({ user, type, title, body: body.slice(0, 400), link })));
    for (const doc of docs) emitToUser(doc.user, 'notification:new', serializeNotification(doc));

    // In-app notifications always arrive. Push and email follow each person's own preferences.
    const group = notificationGroup(type);
    const users = await User.find({ _id: { $in: ids } })
      .select('email name notificationPrefs')
      .lean();
    const allows = (u, channel, fallback) => u.notificationPrefs?.[channel]?.[group] ?? fallback;
    const pushIds = users.filter((u) => allows(u, 'push', true)).map((u) => u._id.toString());
    // Users without LocalFix open get the same notification as a Web Push message (not awaited).
    if (pushIds.length) sendPush(pushIds, { title, body, link, tag: type }, { skipOnline: true });
    if (env.hasSmtp) {
      for (const u of users) {
        if (allows(u, 'email', group !== 'messages'))
          sendMail(notificationEmail(u, { title, body, link: link ? `${env.APP_URL}${link}` : '' })).catch(() => {});
      }
    }
  } catch (err) {
    log('notify').error({ err: err.message }, 'notification failed');
  }
}

export async function notifyAdmins(payload) {
  const admins = await User.find({ role: 'admin', status: 'active' }).select('_id').lean();
  await notify(
    admins.map((a) => a._id),
    payload
  );
}

export function track(type, { path = '', query = '', role = 'guest' } = {}) {
  AnalyticsEvent.create({ type, path: path.slice(0, 200), query: query.slice(0, 100), role, day: dayKey() }).catch(() => {});
}
