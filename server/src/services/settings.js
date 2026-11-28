import { Setting } from '../models/Setting.js';

const KEY = 'platform';

export const DEFAULT_SETTINGS = {
  commissionPercent: 10, // taken from the provider's side of every paid job
  minPayout: 500,
  referralBonus: 200, // credited to both people once the invited person completes a first job
  maxTopup: 200_000,
  announcement: { active: false, text: '', tone: 'info' },
};

let cache = null;

/** Platform settings an admin can change at runtime. Missing keys fall back to the defaults. */
export async function getSettings() {
  if (cache) return cache;
  const doc = await Setting.findOne({ key: KEY }).lean();
  cache = { ...DEFAULT_SETTINGS, ...(doc?.value || {}), announcement: { ...DEFAULT_SETTINGS.announcement, ...(doc?.value?.announcement || {}) } };
  return cache;
}

export async function updateSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch, announcement: { ...current.announcement, ...(patch.announcement || {}) } };
  await Setting.findOneAndUpdate({ key: KEY }, { $set: { value: next } }, { upsert: true });
  cache = next;
  return next;
}

/** The seed and the tests replace the whole database, so the cached copy must be dropped with it. */
export function clearSettingsCache() {
  cache = null;
}
