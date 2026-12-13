import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { Category } from '../models/index.js';
import { analyzeProblem } from '../services/assistant.js';
import { serializeCategory } from '../utils/serialize.js';

const router = Router();

// Each call may reach a paid AI API, so this is much tighter than the general API limit.
const assistantLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { error: { message: 'You are using the assistant very quickly. Please wait a minute.' } },
});

// Photos arrive as small data URLs (the browser downsizes them to about 1024 px JPEG first).
const imageSchema = z
  .string()
  .max(1_500_000, 'Each photo must be under about 1 MB.')
  .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/, 'Photos must be JPEG, PNG or WebP.');

const describeSchema = z
  .object({
    text: z.string().trim().max(1500, 'Keep the description under 1,500 characters.').default(''),
    images: z.array(imageSchema).max(3, 'Attach up to 3 photos.').default([]),
  })
  .refine((b) => b.text.length >= 10 || b.images.length > 0, { message: 'Describe the problem in at least 10 characters, or add a photo.', path: ['text'] });

/** Suggests a category, title, urgency and follow-up questions from the customer's words and photos. */
router.post('/describe', assistantLimiter, validate(describeSchema), async (req, res) => {
  const categories = await Category.find({ active: true }).sort({ order: 1, name: 1 }).lean();
  // The AI engines are paid per call, so only signed-in members reach them; guests get the free rule engine.
  const { categorySlug, source, ...suggestion } = await analyzeProblem(req.body.text, categories, req.body.images, { allowPaid: Boolean(req.user) });
  const category = categories.find((c) => c.slug === categorySlug) || null;
  res.json({
    suggestion: { ...suggestion, category: category ? serializeCategory(category) : null },
    engine: source,
    usedPhotos: source === 'azure' && req.body.images.length > 0,
  });
});

export default router;
