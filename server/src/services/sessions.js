import { Session } from '../models/Session.js';
import { clearSessionCookie, setSessionCookie } from '../utils/tokens.js';

const SESSION_DAYS = 30;

/** "Chrome on Windows" style label from the User-Agent header. Good enough to recognise a device. */
export function describeDevice(ua = '') {
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Safari\//.test(ua)
            ? 'Safari'
            : '';
  const os = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || (ua ? ua.slice(0, 40) : 'Unknown device');
}

/** Keeps only the network part of an address: 203.0.113.x or the first three groups of an IPv6 address. */
export function ipHint(ip = '') {
  if (ip === '::1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.')) return '';
  const v4 = ip.match(/(\d+\.\d+\.\d+)\.\d+$/);
  if (v4) return `${v4[1]}.x`;
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}::`;
  return '';
}

/** Records a new signed-in device and sets the session cookie that carries its id. */
export async function startSession(req, res, user, method = 'password') {
  const session = await Session.create({
    user: user._id,
    device: describeDevice(req.get('user-agent') || ''),
    ipHint: ipHint(req.ip || ''),
    method,
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000),
  });
  setSessionCookie(res, user, session._id.toString());
  return session;
}

/** Returns the live session for a token's session id, refreshing "last seen" at most every 5 minutes. */
export async function touchSession(sid, userId) {
  const session = await Session.findOne({ _id: sid, user: userId, revokedAt: null }).select('lastSeenAt').lean();
  if (!session) return null;
  if (Date.now() - new Date(session.lastSeenAt).getTime() > 5 * 60 * 1000) {
    Session.updateOne({ _id: sid }, { $set: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000) } }).catch(() => {});
  }
  return session;
}

export async function endSession(req, res) {
  if (req.sessionId) await Session.updateOne({ _id: req.sessionId }, { $set: { revokedAt: new Date() } }).catch(() => {});
  clearSessionCookie(res);
}

export async function revokeAllSessions(userId, exceptId) {
  await Session.updateMany({ user: userId, revokedAt: null, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }, { $set: { revokedAt: new Date() } });
}
