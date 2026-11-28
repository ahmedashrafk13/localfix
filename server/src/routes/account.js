// Personal lists and preferences of the signed-in user: saved providers, blocked people,
// saved addresses, notification preferences and language.
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { authLimiter } from '../middleware/security.js';
import { validate } from '../middleware/validate.js';
import { checkPhoneVerification, smsVerifierName, startPhoneVerification, toE164Pk } from '../integrations/twilio.js';
import { env } from '../config/env.js';
import { User } from '../models/index.js';
import { NOTIFICATION_GROUPS } from '../models/User.js';
import { assertObjectId, badRequest, conflict, notFound, sameId } from '../utils/http.js';
import { providerCard, selfUser, userSummary } from '../utils/serialize.js';

const router = Router();
router.use(requireAuth);

const PROVIDER_FIELDS = 'name avatar role status city area createdAt lastSeenAt provider';

/* ---------- Saved providers ---------- */

router.get('/me/favorites', requireRole('customer'), async (req, res) => {
  const providers = await User.find({ _id: { $in: req.user.favorites || [] }, role: 'provider', status: 'active' })
    .select(PROVIDER_FIELDS)
    .populate('provider.categories');
  const order = new Map((req.user.favorites || []).map((id, i) => [id.toString(), i]));
  providers.sort((a, b) => order.get(b._id.toString()) - order.get(a._id.toString())); // most recently saved first
  res.json({ items: providers.map(providerCard) });
});

router.put('/me/favorites/:id', requireRole('customer'), async (req, res) => {
  assertObjectId(req.params.id, 'Provider');
  if ((req.user.favorites || []).length >= 100) throw conflict('You can save up to 100 providers.');
  if (!(await User.exists({ _id: req.params.id, role: 'provider', status: 'active' }))) throw notFound('Provider not found.');
  await User.updateOne({ _id: req.user._id }, { $addToSet: { favorites: req.params.id } });
  res.json({ ok: true, favorite: true });
});

router.delete('/me/favorites/:id', requireRole('customer'), async (req, res) => {
  assertObjectId(req.params.id, 'Provider');
  await User.updateOne({ _id: req.user._id }, { $pull: { favorites: req.params.id } });
  res.json({ ok: true, favorite: false });
});

/* ---------- Blocked people ---------- */

router.get('/me/blocked', async (req, res) => {
  const users = await User.find({ _id: { $in: req.user.blocked || [] } }).select('name avatar role');
  res.json({ items: users.map((u) => userSummary(u, { fullName: u.role === 'provider' })) });
});

/** Blocking stops messages, offers and invitations in both directions. The other person is not told. */
router.put('/me/blocked/:id', async (req, res) => {
  assertObjectId(req.params.id, 'User');
  if (sameId(req.params.id, req.user._id)) throw badRequest('You cannot block yourself.');
  const other = await User.findById(req.params.id).select('role');
  if (!other) throw notFound('User not found.');
  if (other.role === 'admin') throw badRequest('You cannot block the LocalFix team.');
  if ((req.user.blocked || []).length >= 200) throw conflict('Your block list is full.');
  await User.updateOne({ _id: req.user._id }, { $addToSet: { blocked: other._id }, $pull: { favorites: other._id } });
  res.json({ ok: true, blocked: true });
});

router.delete('/me/blocked/:id', async (req, res) => {
  assertObjectId(req.params.id, 'User');
  await User.updateOne({ _id: req.user._id }, { $pull: { blocked: req.params.id } });
  res.json({ ok: true, blocked: false });
});

/* ---------- Saved addresses ---------- */

const addressSchema = z.object({
  label: z.string().trim().min(1, 'Give this address a name, like Home.').max(40),
  city: z.string().trim().min(2, 'Choose a city.').max(60),
  area: z.string().trim().min(2, 'Choose an area.').max(60),
  address: z.string().trim().max(200).optional().default(''),
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
});

const serializeAddress = (a) => ({ id: a._id.toString(), label: a.label, city: a.city, area: a.area, address: a.address, lat: a.lat, lng: a.lng });

router.get('/me/addresses', (req, res) => {
  res.json({ items: (req.user.addresses || []).map(serializeAddress) });
});

router.post('/me/addresses', validate(addressSchema), async (req, res) => {
  if ((req.user.addresses || []).length >= 10) throw conflict('You can save up to 10 addresses.');
  req.user.addresses.push(req.body);
  await req.user.save();
  res.status(201).json({ items: req.user.addresses.map(serializeAddress) });
});

router.patch('/me/addresses/:id', validate(addressSchema.partial()), async (req, res) => {
  assertObjectId(req.params.id, 'Address');
  const address = req.user.addresses.id(req.params.id);
  if (!address) throw notFound('Address not found.');
  Object.assign(address, req.body);
  await req.user.save();
  res.json({ items: req.user.addresses.map(serializeAddress) });
});

router.delete('/me/addresses/:id', async (req, res) => {
  assertObjectId(req.params.id, 'Address');
  req.user.addresses.pull({ _id: req.params.id });
  await req.user.save();
  res.json({ items: req.user.addresses.map(serializeAddress) });
});

/* ---------- Notification preferences and language ---------- */

const channel = z.object(Object.fromEntries(NOTIFICATION_GROUPS.map((g) => [g, z.boolean().optional()]))).optional();
const preferencesSchema = z.object({ email: channel, push: channel, locale: z.enum(['en', 'ur']).optional() });

router.patch('/me/preferences', validate(preferencesSchema), async (req, res) => {
  const set = {};
  for (const ch of ['email', 'push']) {
    for (const [group, on] of Object.entries(req.body[ch] || {})) if (on !== undefined) set[`notificationPrefs.${ch}.${group}`] = on;
  }
  if (req.body.locale) set.locale = req.body.locale;
  if (!Object.keys(set).length) throw badRequest('Nothing to update.');
  const user = await User.findByIdAndUpdate(req.user._id, { $set: set }, { new: true });
  res.json({ user: selfUser(user) });
});

/* ---------- Phone number verification (SMS one-time code) ---------- */

router.post('/me/phone/verification', authLimiter, validate(z.object({ phone: z.string().trim().min(10).max(20) })), async (req, res) => {
  const phone = toE164Pk(req.body.phone);
  if (!phone) throw badRequest('Enter a Pakistani mobile number, for example 0300 1234567.', { phone: 'Enter a valid mobile number.' });
  const taken = await User.exists({ _id: { $ne: req.user._id }, phone, phoneVerifiedAt: { $ne: null } });
  if (taken) throw conflict('This number is already verified on another account.');
  const result = await startPhoneVerification(phone);
  await User.updateOne({ _id: req.user._id }, { phonePending: phone });
  res.status(202).json({
    phone,
    channel: 'sms',
    provider: smsVerifierName(),
    // Development only: no SMS provider configured, so the code is returned for testing.
    ...(result.devCode && env.EXPOSE_DEV_LINKS ? { devCode: result.devCode } : {}),
  });
});

router.post(
  '/me/phone/verification/check',
  authLimiter,
  validate(
    z.object({
      code: z
        .string()
        .trim()
        .regex(/^[0-9]{4,8}$/, 'Enter the code from the SMS.'),
    })
  ),
  async (req, res) => {
    const me = await User.findById(req.user._id).select('+phonePending');
    if (!me.phonePending) throw badRequest('Request a code first.');
    const ok = await checkPhoneVerification(me.phonePending, req.body.code);
    if (!ok) throw badRequest('That code is wrong or has expired.', { code: 'Wrong or expired code.' });
    me.phone = me.phonePending;
    me.phonePending = '';
    me.phoneVerifiedAt = new Date();
    await me.save();
    res.json({ user: selfUser(me) });
  }
);

export default router;
