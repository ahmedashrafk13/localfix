// Phone number verification by SMS through Twilio Verify (https://www.twilio.com/docs/verify/api).
//
// Twilio generates, sends, rate-limits and checks the one-time code, so LocalFix never stores it.
// Enabled when TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID are set.
// Without them, a development verifier issues a 6-digit code that the API returns as `devCode`
// (only outside production), so the flow can be demonstrated and tested without an account.
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const log = logger.child({ module: 'twilio' });

function twilioVerifier() {
  const base = `https://verify.twilio.com/v2/Services/${env.TWILIO_VERIFY_SERVICE_SID}`;
  const auth = `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`;
  async function call(path, form) {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      log.warn({ status: res.status, code: body.code }, 'twilio verify call failed');
      // 60203: max send attempts reached; 60200: invalid parameter (usually the number).
      const message =
        body.code === 60203
          ? 'Too many codes requested for this number. Try again in 10 minutes.'
          : body.code === 60200
            ? 'That phone number is not valid.'
            : 'The SMS service is unavailable right now. Please try again.';
      const err = new Error(message);
      err.status = res.status === 429 || body.code === 60203 ? 429 : res.status >= 500 ? 503 : 400;
      throw err;
    }
    return body;
  }
  return {
    name: 'twilio',
    async start(phone) {
      await call('/Verifications', { To: phone, Channel: 'sms' });
      return {};
    },
    async check(phone, code) {
      // Twilio answers 404 once a verification has expired or been used.
      try {
        const body = await call('/VerificationCheck', { To: phone, Code: code });
        return body.status === 'approved';
      } catch (err) {
        if (err.status === 400 || err.status === 404) return false;
        throw err;
      }
    },
  };
}

/** In-memory development verifier: codes expire after 10 minutes and allow 5 attempts. */
function devVerifier() {
  const pending = new Map();
  return {
    name: 'development',
    async start(phone) {
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      pending.set(phone, { code, expires: Date.now() + 10 * 60_000, attempts: 0 });
      log.info({ phone: `${phone.slice(0, 5)}*****` }, 'development SMS code issued');
      return { devCode: code };
    },
    async check(phone, code) {
      const entry = pending.get(phone);
      if (!entry || entry.expires < Date.now() || entry.attempts >= 5) return false;
      entry.attempts += 1;
      const ok = crypto.timingSafeEqual(Buffer.from(entry.code), Buffer.from(String(code).padStart(6, '0').slice(0, 6)));
      if (ok) pending.delete(phone);
      return ok;
    },
  };
}

const configured = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_VERIFY_SERVICE_SID);
let verifier = configured ? twilioVerifier() : devVerifier();

export function smsVerifierName() {
  return verifier.name;
}

/** Tests inject a fake verifier with the same { name, start, check } shape. */
export function setSmsVerifier(next) {
  verifier = next || (configured ? twilioVerifier() : devVerifier());
}

export function startPhoneVerification(phone) {
  return verifier.start(phone);
}

export function checkPhoneVerification(phone, code) {
  return verifier.check(phone, code);
}

/** Normalises Pakistani mobile numbers to E.164 (+923XXXXXXXXX); returns null if it is not one. */
export function toE164Pk(input) {
  const digits = String(input || '').replace(/[\s()-]/g, '');
  const m = digits.match(/^(?:\+92|0092|92|0)?(3\d{9})$/);
  return m ? `+92${m[1]}` : null;
}
