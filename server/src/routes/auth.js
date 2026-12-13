import crypto from 'node:crypto';
import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter, loginAccountLimiter, twoFactorAccountLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { Category } from '../models/Category.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { googleEnabled, verifyGoogleToken } from '../services/google.js';
import { notify, notifyAdmins, track } from '../services/notify.js';
import { makeReferralCode } from '../services/payments.js';
import { endSession, revokeAllSessions, startSession } from '../services/sessions.js';
import { disconnectUser } from '../socket/index.js';
import { assertObjectId, badRequest, conflict, forbidden, notFound, unauthorized } from '../utils/http.js';
import { resetEmail, sendMail, verificationEmail } from '../utils/mailer.js';
import { selfUser } from '../utils/serialize.js';
import { createOneTimeToken, hashToken, signTwoFactorTicket, verifyTwoFactorTicket } from '../utils/tokens.js';
import { generateBackupCodes, generateSecret, otpauthUrl, verifyTotp } from '../utils/totp.js';

const router = Router();

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be at most 72 characters.')
  .regex(/[A-Za-z]/, 'Password must contain a letter.')
  .regex(/\d/, 'Password must contain a number.');

const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address.').max(160);
const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9\s-]{10,16}$/, 'Enter a valid phone number, e.g. 0300 1234567.');

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(80),
  email: emailSchema,
  phone: phoneSchema,
  password: passwordSchema,
  role: z.enum(['customer', 'provider']),
  city: z.string().trim().min(2, 'Choose your city.').max(60),
  area: z.string().trim().max(60).optional().default(''),
  categories: z.array(z.string()).max(6).optional().default([]),
  referralCode: z.string().trim().toUpperCase().max(12).optional().default(''),
});

/**
 * Base URL for links in emails. Request headers are attacker-controlled, so they are never trusted blindly
 * (host header injection would let someone receive a victim's reset link):
 * - APP_URL when configured (recommended in production);
 * - in development, the browser's Origin only if it is a local address (Vite on 5173 or the API port);
 * - in production without APP_URL, the Host header, which the hosting proxy has already validated.
 */
function appUrl(req) {
  if (env.APP_URL_SET) return env.APP_URL;
  if (!env.isProd) {
    const origin = req.get('origin') || '';
    const local = [`http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:${env.PORT}`, `http://127.0.0.1:${env.PORT}`];
    return local.includes(origin) ? origin : env.APP_URL;
  }
  return `${req.protocol}://${req.get('host')}`;
}

async function issueVerification(user, req) {
  const { raw, hash } = createOneTimeToken();
  user.emailVerifyTokenHash = hash;
  user.emailVerifyExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
  await user.save();
  const link = `${appUrl(req)}/verify-email?token=${raw}`;
  await sendMail(verificationEmail(user, link));
  return env.EXPOSE_DEV_LINKS ? link : undefined;
}

/** A referral code that no other account has. */
async function uniqueReferralCode(name) {
  for (let i = 0; i < 5; i += 1) {
    const code = makeReferralCode(name);
    if (!(await User.exists({ referralCode: code }))) return code;
  }
  return crypto.randomBytes(5).toString('hex').toUpperCase();
}

async function providerProfileFor(categories, area) {
  const validIds = categories.length
    ? (await Category.find({ _id: { $in: categories.filter((id) => /^[a-f\d]{24}$/i.test(id)) }, active: true }).select('_id')).map((c) => c._id)
    : [];
  return { categories: validIds, serviceAreas: area ? [area] : [] };
}

async function welcome(user) {
  track('signup', { role: user.role });
  if (user.role === 'provider') {
    await notifyAdmins({ type: 'verification', title: 'New provider signed up', body: `${user.name} joined as a provider.`, link: '/admin/verifications' });
  }
}

router.post('/register', authLimiter, validate(registerSchema), async (req, res) => {
  const data = req.body;
  if (await User.exists({ email: data.email })) throw conflict('An account with this email already exists. Try logging in instead.');

  let inviter = null;
  if (data.referralCode) {
    inviter = await User.findOne({ referralCode: data.referralCode, status: 'active' }).select('_id');
    if (!inviter) throw badRequest('That referral code was not recognised.', { referralCode: 'Not a valid code.' });
  }

  const user = new User({
    name: data.name,
    email: data.email,
    phone: data.phone,
    role: data.role,
    city: data.city,
    area: data.area,
    emailVerified: !env.REQUIRE_EMAIL_VERIFICATION,
    referralCode: await uniqueReferralCode(data.name),
    referredBy: inviter?._id,
  });
  await user.setPassword(data.password);
  if (data.role === 'provider') user.provider = await providerProfileFor(data.categories, data.area);
  await user.save();

  const devLink = env.REQUIRE_EMAIL_VERIFICATION ? await issueVerification(user, req) : undefined;
  await startSession(req, res, user, 'signup');
  await welcome(user);
  res.status(201).json({ user: selfUser(user), ...(devLink ? { devLink } : {}) });
});

const loginSchema = z.object({ email: emailSchema, password: z.string().min(1, 'Enter your password.').max(200) });

function assertNotSuspended(user) {
  if (user.status === 'suspended') {
    throw forbidden(`This account is suspended${user.suspendedReason ? `: ${user.suspendedReason}` : '.'} Contact support if you think this is a mistake.`);
  }
}

router.post('/login', authLimiter, loginAccountLimiter, validate(loginSchema), async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select('+passwordHash');
  // Same message for unknown email and wrong password, so accounts cannot be enumerated.
  if (!user || !(await user.comparePassword(req.body.password))) throw unauthorized('Incorrect email or password.');
  assertNotSuspended(user);

  if (user.twoFactor?.enabled) {
    // The password was right, but the session only starts once the authenticator code is checked.
    const ticket = signTwoFactorTicket(user);
    return res.json({ twoFactorRequired: true, ticket });
  }
  user.lastSeenAt = new Date();
  await user.save();
  await startSession(req, res, user, 'password');
  res.json({ user: selfUser(user) });
});

router.post('/logout', async (req, res) => {
  await endSession(req, res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  res.json({ user: selfUser(req.user), config: { requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION } });
});

router.post('/verify-email', validate(z.object({ token: z.string().min(10).max(200) })), async (req, res) => {
  const user = await User.findOne({
    emailVerifyTokenHash: hashToken(req.body.token),
    emailVerifyExpires: { $gt: new Date() },
  });
  if (!user) throw badRequest('This verification link is invalid or has expired. Request a new one from your dashboard.');
  user.emailVerified = true;
  user.emailVerifyTokenHash = undefined;
  user.emailVerifyExpires = undefined;
  await user.save();
  res.json({ ok: true, user: selfUser(user) });
});

router.post('/resend-verification', authLimiter, requireAuth, async (req, res) => {
  if (req.user.emailVerified) return res.json({ ok: true, alreadyVerified: true });
  const devLink = await issueVerification(req.user, req);
  res.json({ ok: true, ...(devLink ? { devLink } : {}) });
});

router.post('/forgot-password', authLimiter, validate(z.object({ email: emailSchema })), async (req, res) => {
  const user = await User.findOne({ email: req.body.email, status: 'active' });
  let devLink;
  if (user) {
    const { raw, hash } = createOneTimeToken();
    user.passwordResetTokenHash = hash;
    user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();
    const link = `${appUrl(req)}/reset-password?token=${raw}`;
    await sendMail(resetEmail(user, link));
    if (env.EXPOSE_DEV_LINKS) devLink = link;
  }
  res.json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.', ...(devLink ? { devLink } : {}) });
});

router.post('/reset-password', authLimiter, validate(z.object({ token: z.string().min(10).max(200), password: passwordSchema })), async (req, res) => {
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(req.body.token),
    passwordResetExpires: { $gt: new Date() },
  });
  if (!user) throw badRequest('This reset link is invalid or has expired. Please request a new one.');
  await user.setPassword(req.body.password);
  user.hasPassword = true;
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpires = undefined;
  user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out every other device
  user.emailVerified = true; // they proved access to the inbox
  await user.save();
  await revokeAllSessions(user._id);
  disconnectUser(user._id);
  // With two-step verification on, the emailed link alone must not open a session: the user signs in
  // with the new password and an authenticator code, so a compromised inbox is not enough.
  const signIn = user.status === 'active' && !user.twoFactor?.enabled;
  if (signIn) await startSession(req, res, user, 'reset');
  res.json({ ok: true, user: signIn ? selfUser(user) : null, ...(user.twoFactor?.enabled ? { twoFactorRequired: true } : {}) });
});

router.patch(
  '/password',
  authLimiter, // the current password is checked here, so it must not be guessable at speed
  requireAuth,
  validate(z.object({ currentPassword: z.string().max(200).optional().default(''), newPassword: passwordSchema })),
  async (req, res) => {
    const user = await User.findById(req.user._id).select('+passwordHash');
    // An account created with Google has no password yet, so there is nothing to confirm.
    if (user.hasPassword !== false && !(await user.comparePassword(req.body.currentPassword))) {
      throw badRequest('Your current password is incorrect.', { currentPassword: 'Incorrect password.' });
    }
    await user.setPassword(req.body.newPassword);
    user.hasPassword = true;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();
    await revokeAllSessions(user._id);
    disconnectUser(user._id);
    await startSession(req, res, user, 'password');
    await notify(user._id, {
      type: 'security',
      title: 'Your password was changed',
      body: 'Every other device was signed out. If this was not you, reset your password now.',
      link: '/settings',
    });
    res.json({ ok: true });
  }
);

/* ---------- Sign in with Google ---------- */

const googleSchema = z.object({
  credential: z.string().min(20).max(4096),
  // Only used when this Google address has no LocalFix account yet.
  role: z.enum(['customer', 'provider']).optional(),
  city: z.string().trim().min(2).max(60).optional(),
  referralCode: z.string().trim().toUpperCase().max(12).optional().default(''),
});

router.post('/google', authLimiter, validate(googleSchema), async (req, res) => {
  const profile = await verifyGoogleToken(req.body.credential);
  let user = await User.findOne({ $or: [{ googleId: profile.googleId }, { email: profile.email }] });
  let created = false;

  if (!user) {
    if (!req.body.role) {
      // The client shows the "customer or provider?" choice and repeats the call with a role.
      return res.status(409).json({
        error: { message: 'Choose how you want to use LocalFix to finish signing up.', code: 'needs_role' },
        profile: { name: profile.name, email: profile.email },
      });
    }
    const inviter = req.body.referralCode ? await User.findOne({ referralCode: req.body.referralCode, status: 'active' }).select('_id') : null;
    user = new User({
      name: profile.name.slice(0, 80),
      email: profile.email,
      role: req.body.role,
      city: req.body.city || 'Islamabad',
      googleId: profile.googleId,
      emailVerified: true, // Google has already verified this address
      hasPassword: false,
      referralCode: await uniqueReferralCode(profile.name),
      referredBy: inviter?._id,
    });
    await user.setPassword(crypto.randomBytes(32).toString('hex')); // unusable until they choose one
    if (req.body.role === 'provider') user.provider = await providerProfileFor([], '');
    await user.save();
    created = true;
    await welcome(user);
  } else {
    assertNotSuspended(user);
    // Pre-account takeover guard: someone may have signed up with this address without ever proving
    // they own it. Google has now proved who does, so whatever that unverified sign-up set (password,
    // two-step verification, open sessions) is wiped before the accounts are linked.
    const unclaimed = !user.emailVerified;
    if (unclaimed) {
      await user.setPassword(crypto.randomBytes(32).toString('hex'));
      user.hasPassword = false;
      user.twoFactor = { enabled: false };
      user.tokenVersion = (user.tokenVersion || 0) + 1;
    }
    if (!user.googleId) user.googleId = profile.googleId;
    user.emailVerified = true;
    user.lastSeenAt = new Date();
    await user.save();
    if (unclaimed) {
      await revokeAllSessions(user._id);
      disconnectUser(user._id);
    }
    // Google proves the email, not the second factor the user chose for LocalFix.
    if (user.twoFactor?.enabled) return res.json({ twoFactorRequired: true, ticket: signTwoFactorTicket(user) });
  }
  await startSession(req, res, user, 'google');
  res.status(created ? 201 : 200).json({ user: selfUser(user), created });
});

/* ---------- Two-step verification (authenticator app) ---------- */

router.post(
  '/2fa/verify',
  authLimiter,
  twoFactorAccountLimiter,
  validate(z.object({ ticket: z.string().min(20).max(600), code: z.string().trim().min(6).max(12) })),
  async (req, res) => {
    let payload;
    try {
      payload = verifyTwoFactorTicket(req.body.ticket);
    } catch {
      throw unauthorized('That sign-in attempt has expired. Enter your password again.');
    }
    const user = await User.findById(payload.sub).select('+twoFactor.secret +twoFactor.backupCodes');
    if (!user || (user.tokenVersion || 0) !== (payload.tv || 0) || !user.twoFactor?.enabled) throw unauthorized('That sign-in attempt is not valid.');
    assertNotSuspended(user);

    const code = req.body.code.trim().toLowerCase();
    let usedBackup = false;
    if (!verifyTotp(user.twoFactor.secret, code)) {
      const hash = hashToken(code);
      const index = (user.twoFactor.backupCodes || []).indexOf(hash);
      if (index < 0) throw badRequest('That code is not correct. Check your authenticator app and try again.', { code: 'Incorrect code.' });
      user.twoFactor.backupCodes.splice(index, 1); // each recovery code works once
      usedBackup = true;
    }
    user.lastSeenAt = new Date();
    await user.save();
    await startSession(req, res, user, 'two_factor');
    if (usedBackup) {
      await notify(user._id, {
        type: 'security',
        title: 'A recovery code was used to sign in',
        body: `You have ${user.twoFactor.backupCodes.length} recovery codes left.`,
        link: '/settings',
      });
    }
    res.json({ user: selfUser(user) });
  }
);

/** Step 1: create a secret and show it as a QR code. Nothing is switched on until a code is confirmed. */
router.post('/2fa/setup', requireAuth, async (req, res) => {
  if (req.user.twoFactor?.enabled) throw conflict('Two-step verification is already on.');
  const secret = generateSecret();
  await User.updateOne({ _id: req.user._id }, { $set: { 'twoFactor.secret': secret, 'twoFactor.enabled': false } });
  const url = otpauthUrl(secret, req.user.email);
  res.json({ secret, otpauthUrl: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
});

/** Step 2: prove the authenticator app works, then two-step verification is on. Returns the recovery codes once. */
router.post('/2fa/enable', authLimiter, requireAuth, validate(z.object({ code: z.string().trim().min(6).max(7) })), async (req, res) => {
  const user = await User.findById(req.user._id).select('+twoFactor.secret');
  if (user.twoFactor?.enabled) throw conflict('Two-step verification is already on.');
  if (!user.twoFactor?.secret) throw badRequest('Start the setup again to get a new QR code.');
  if (!verifyTotp(user.twoFactor.secret, req.body.code))
    throw badRequest('That code is not correct. Check your authenticator app and try again.', { code: 'Incorrect code.' });
  const backupCodes = generateBackupCodes();
  user.twoFactor.enabled = true;
  user.twoFactor.enabledAt = new Date();
  user.twoFactor.backupCodes = backupCodes.map(hashToken);
  await user.save();
  await notify(user._id, {
    type: 'security',
    title: 'Two-step verification is on',
    body: 'You will be asked for a code from your authenticator app when you log in.',
    link: '/settings',
  });
  res.json({ ok: true, backupCodes, user: selfUser(user) });
});

router.post(
  '/2fa/disable',
  authLimiter, // accepts a 6-digit code: without a limit it could be brute-forced from a stolen session
  requireAuth,
  validate(z.object({ password: z.string().max(200).optional().default(''), code: z.string().trim().max(12).optional().default('') })),
  async (req, res) => {
    const user = await User.findById(req.user._id).select('+passwordHash +twoFactor.secret');
    if (!user.twoFactor?.enabled) return res.json({ ok: true, user: selfUser(user) });
    const passwordOk = user.hasPassword !== false && req.body.password && (await user.comparePassword(req.body.password));
    const codeOk = req.body.code && verifyTotp(user.twoFactor.secret, req.body.code);
    if (!passwordOk && !codeOk) throw badRequest('Enter your password or a current code to turn this off.', { password: 'Incorrect.' });
    user.twoFactor = { enabled: false };
    await user.save();
    await notify(user._id, {
      type: 'security',
      title: 'Two-step verification was turned off',
      body: 'If this was not you, change your password now.',
      link: '/settings',
    });
    res.json({ ok: true, user: selfUser(user) });
  }
);

/* ---------- Signed-in devices ---------- */

router.get('/sessions', requireAuth, async (req, res) => {
  const sessions = await Session.find({ user: req.user._id, revokedAt: null }).sort({ lastSeenAt: -1 }).limit(30).lean();
  res.json({
    items: sessions.map((s) => ({
      id: s._id.toString(),
      device: s.device,
      ipHint: s.ipHint,
      method: s.method,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      current: s._id.toString() === req.sessionId,
    })),
  });
});

router.post('/sessions/revoke-others', requireAuth, async (req, res) => {
  await revokeAllSessions(req.user._id, req.sessionId);
  res.json({ ok: true });
});

router.delete('/sessions/:id', requireAuth, async (req, res) => {
  assertObjectId(req.params.id, 'Session');
  const done = await Session.findOneAndUpdate({ _id: req.params.id, user: req.user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (!done) throw notFound('Session not found.');
  res.json({ ok: true, signedOut: req.params.id === req.sessionId });
});

export { googleEnabled };
export default router;
