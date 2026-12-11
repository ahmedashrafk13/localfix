import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export const SESSION_COOKIE = 'lf_session';

export function signSession(user, sid) {
  return jwt.sign({ sub: user._id.toString(), role: user.role, tv: user.tokenVersion || 0, typ: 'session', ...(sid ? { sid } : {}) }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: `${env.SESSION_HOURS}h`,
  });
}

/**
 * Verifies a session token (cookie, bearer header or socket handshake). Other tokens signed with the
 * same secret, such as the short-lived two-step ticket issued after the password check, carry a
 * `purpose` and are refused here: a password-only ticket must never open the account.
 */
export function verifySession(token) {
  const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (payload.purpose || (payload.typ && payload.typ !== 'session')) throw new Error('not a session token');
  return payload;
}

const TWO_FACTOR_PURPOSE = '2fa';

/** Proof that the password was right; exchanged for a session only with a valid authenticator code. */
export function signTwoFactorTicket(user) {
  return jwt.sign({ sub: user._id.toString(), purpose: TWO_FACTOR_PURPOSE, tv: user.tokenVersion || 0 }, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: '5m',
  });
}

export function verifyTwoFactorTicket(ticket) {
  const payload = jwt.verify(ticket, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (payload.purpose !== TWO_FACTOR_PURPOSE) throw new Error('not a two-step ticket');
  return payload;
}

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.isProd,
    maxAge: env.SESSION_HOURS * 60 * 60 * 1000,
    path: '/',
  };
}

/** `sid` is the id of the Session document for this device (see services/sessions.js). */
export function setSessionCookie(res, user, sid) {
  res.cookie(SESSION_COOKIE, signSession(user, sid), cookieOptions());
}

export function clearSessionCookie(res) {
  const { maxAge: _maxAge, ...rest } = cookieOptions();
  res.clearCookie(SESSION_COOKIE, rest);
}

/** Random single-use token: the raw value goes to the user, only the SHA-256 hash is stored. */
export function createOneTimeToken() {
  const raw = crypto.randomBytes(32).toString('hex');
  return { raw, hash: hashToken(raw) };
}

export function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

export function parseCookieHeader(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(value);
      } catch {
        out[key] = value;
      }
    }
  }
  return out;
}
