import { Router } from 'express';
import { z } from 'zod';
import { CITIES } from '../config/places.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { Category, ServiceRequest, User } from '../models/index.js';
import { escapeRegex } from '../utils/http.js';
import { serializeCategory } from '../utils/serialize.js';
import { blockedIdsFor } from './requests.js';

/**
 * Type-ahead suggestions for the search boxes. Every answer is small (a handful of items) and
 * cheap: an indexed filter, a short limit and only the fields the dropdown draws.
 */
const router = Router();

const LIMIT = 6;
const termSchema = z.object({ q: z.string().trim().min(2, 'Type at least 2 characters.').max(60) });

/** Common job titles per service, offered while a customer writes their request title. */
export const COMMON_TITLES = {
  plumbing: [
    'Kitchen sink pipe leaking under the cabinet',
    'Bathroom tap dripping and needs a new washer',
    'Geyser not heating water',
    'Water motor not pumping to the roof tank',
    'Blocked bathroom drain',
    'Toilet flush not working',
    'Install a new washbasin',
  ],
  electrical: [
    'Socket sparking in the bedroom',
    'Breaker keeps tripping',
    'Ceiling fan making noise and running slow',
    'Install new LED lights in the lounge',
    'Rewire the kitchen sockets',
    'Change-over switch for the generator',
    'Doorbell not working',
  ],
  'ac-repair': [
    'Split AC service before summer',
    'AC not cooling, may need a gas refill',
    'Inverter AC leaking water indoors',
    'Install a new split AC',
    'Shift AC to another room',
    'AC outdoor unit making noise',
  ],
  'car-mechanic': [
    'Car battery dead, needs a jump start or replacement',
    'Car AC not cooling',
    'Brake pads squeaking',
    'Engine tune-up and oil change at home',
    'Car not starting in the morning',
    'Check engine light is on',
  ],
  'home-cleaning': [
    'Deep cleaning for a 3-bedroom house',
    'Sofa and carpet shampoo',
    'Kitchen deep clean and degreasing',
    'Move-in cleaning for a new flat',
    'Water tank cleaning',
    'Bathroom tiles and grout cleaning',
  ],
  carpentry: [
    'Wardrobe door hinge broken',
    'Fix a jammed main door lock',
    'Assemble a new bed and side tables',
    'Kitchen cabinet doors loose',
    'Repair a wobbly dining table',
    'Install wall shelves',
  ],
  painting: [
    'Paint a 2-bedroom flat',
    'Damp patches on the bedroom wall',
    'Exterior weather coat for the house',
    'Repaint the main gate and grills',
    'Touch-up paint after moving out',
  ],
  'appliance-repair': [
    'Washing machine not spinning',
    'Fridge not cooling',
    'Microwave stopped heating',
    'Automatic washing machine showing an error code',
    'Water dispenser leaking',
    'Deep freezer making noise',
  ],
  'pest-control': [
    'Termite treatment for wooden doors',
    'Cockroaches in the kitchen',
    'Bed bug treatment for two rooms',
    'Mosquito spray for the lawn',
    'Rats in the store room',
  ],
  'solar-ups': [
    'UPS battery not holding charge',
    'Install a 5 kW solar system',
    'Solar panels need cleaning',
    'Inverter showing a fault light',
    'Replace UPS batteries',
    'Net metering setup help',
  ],
};

/** Puts matches that start with the term first, then the rest in their original order. */
function startsFirst(items, term, key = (x) => x) {
  const t = term.toLowerCase();
  const first = items.filter((x) => key(x).toLowerCase().startsWith(t));
  return [...first, ...items.filter((x) => !first.includes(x))];
}

/** Verified providers by name, headline, area, service area or service name. Public. */
router.get('/providers', validate(termSchema, 'query'), async (req, res) => {
  const rx = new RegExp(escapeRegex(req.q.q), 'i');
  const cats = await Category.find({ name: rx }).select('_id').lean();
  const filter = {
    role: 'provider',
    status: 'active',
    'provider.verification.status': 'verified',
    $or: [
      { name: rx },
      { 'provider.headline': rx },
      { area: rx },
      { 'provider.serviceAreas': rx },
      ...(cats.length ? [{ 'provider.categories': { $in: cats.map((c) => c._id) } }] : []),
    ],
  };
  const docs = await User.find(filter)
    .sort({ 'provider.ratingAvg': -1, 'provider.ratingCount': -1 })
    .limit(LIMIT)
    .select('name avatar city area provider.headline provider.categories provider.ratingAvg provider.ratingCount')
    .populate('provider.categories', 'name slug icon')
    .lean();
  res.set('Cache-Control', 'private, max-age=30');
  res.json({
    items: startsFirst(docs, req.q.q, (d) => d.name).map((d) => ({
      id: d._id.toString(),
      name: d.name,
      avatar: d.avatar || '',
      headline: d.provider?.headline || '',
      city: d.city,
      area: d.area,
      categories: (d.provider?.categories || []).map((c) => c.name),
      ratingAvg: Math.round((d.provider?.ratingAvg || 0) * 10) / 10,
      ratingCount: d.provider?.ratingCount || 0,
    })),
  });
});

/** Open requests by title or area, plus matching neighbourhoods. Signed-in members only. */
router.get('/requests', requireAuth, validate(termSchema, 'query'), async (req, res) => {
  const term = req.q.q;
  const rx = new RegExp(escapeRegex(term), 'i');
  const filter = { status: 'open', removed: false, $or: [{ title: rx }, { 'location.area': rx }] };
  const hidden = await blockedIdsFor(req.user);
  if (hidden.length) filter.customer = { $nin: hidden };
  const docs = await ServiceRequest.find(filter)
    .sort({ createdAt: -1 })
    .limit(LIMIT)
    .select('title location.city location.area category')
    .populate('category')
    .lean();
  const areas = CITIES.flatMap((c) => c.areas.filter((a) => rx.test(a.name)).map((a) => ({ city: c.name, area: a.name })));
  res.set('Cache-Control', 'private, max-age=30');
  res.json({
    requests: startsFirst(docs, term, (d) => d.title).map((d) => ({
      id: d._id.toString(),
      title: d.title,
      city: d.location?.city || '',
      area: d.location?.area || '',
      category: d.category ? serializeCategory(d.category) : null,
    })),
    areas: startsFirst(areas, term, (a) => a.area).slice(0, 4),
  });
});

const titleSchema = z.object({
  category: z.string().trim().max(60).optional(),
  q: z.string().trim().max(100).optional().default(''),
});

/** Common job titles for a service, filtered by what has been typed. Public (guests can draft a request). */
router.get('/titles', validate(titleSchema, 'query'), async (req, res) => {
  const { category, q } = req.q;
  let pool = category && COMMON_TITLES[category] ? COMMON_TITLES[category] : Object.values(COMMON_TITLES).flat();
  if (category && !COMMON_TITLES[category]) {
    // Accept a category id as well as a slug.
    const doc = /^[a-f0-9]{24}$/i.test(category) ? await Category.findById(category).select('slug').lean() : null;
    if (doc && COMMON_TITLES[doc.slug]) pool = COMMON_TITLES[doc.slug];
  }
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? pool.filter((t) => words.every((w) => t.toLowerCase().includes(w))) : pool;
  res.set('Cache-Control', 'public, max-age=300');
  res.json({ items: startsFirst(hits, q).slice(0, 8) });
});

export default router;
