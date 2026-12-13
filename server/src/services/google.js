// "Sign in with Google": verifies the ID token the browser receives from Google Identity Services.
// The token is a JWT signed by Google; it is checked against Google's published keys, and its
// audience must be this app's client id. Enabled only when GOOGLE_CLIENT_ID is set.
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { serviceUnavailable, unauthorized } from '../utils/http.js';

const CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];

let keys = { at: 0, byId: new Map() };

async function loadKeys() {
  if (Date.now() - keys.at < 60 * 60 * 1000 && keys.byId.size) return keys.byId;
  const res = await fetch(CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Google keys: HTTP ${res.status}`);
  const body = await res.json();
  keys = { at: Date.now(), byId: new Map(body.keys.map((k) => [k.kid, crypto.createPublicKey({ key: k, format: 'jwk' })])) };
  return keys.byId;
}

async function verifyWithGoogle(idToken) {
  const decoded = jwt.decode(idToken, { complete: true });
  if (!decoded?.header?.kid) throw unauthorized('That Google sign-in was not valid. Please try again.');
  let byId;
  try {
    byId = await loadKeys();
  } catch {
    throw serviceUnavailable('Google sign-in is temporarily unavailable. Log in with your password instead.');
  }
  const key = byId.get(decoded.header.kid);
  if (!key) throw unauthorized('That Google sign-in was not valid. Please try again.');
  try {
    return jwt.verify(idToken, key, { algorithms: ['RS256'], audience: env.GOOGLE_CLIENT_ID, issuer: ISSUERS });
  } catch {
    throw unauthorized('That Google sign-in has expired. Please try again.');
  }
}

let verifier = verifyWithGoogle;
/** Tests replace the verifier so they never call Google. */
export function setGoogleVerifier(fn) {
  verifier = fn || verifyWithGoogle;
}

export function googleEnabled() {
  return Boolean(env.GOOGLE_CLIENT_ID);
}

/** Returns { googleId, email, name, picture } for a valid token whose email Google has verified. */
export async function verifyGoogleToken(idToken) {
  if (!googleEnabled()) throw serviceUnavailable('Google sign-in is not set up on this server.');
  const claims = await verifier(idToken);
  // A matching email links to an existing LocalFix account, so the address must be positively verified
  // by Google; a missing claim is treated as unverified.
  const verified = claims?.email_verified === true || claims?.email_verified === 'true';
  if (!claims?.sub || !claims.email || !verified) throw unauthorized('Your Google account has no verified email address.');
  return {
    googleId: String(claims.sub),
    email: String(claims.email).toLowerCase(),
    name: claims.name || claims.email.split('@')[0],
    picture: claims.picture || '',
  };
}
