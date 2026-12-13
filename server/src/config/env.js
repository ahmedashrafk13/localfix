import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..', '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

dotenv.config({ path: path.join(SERVER_ROOT, '.env'), quiet: true });

const NODE_ENV = process.env.NODE_ENV || 'development';
const isProd = NODE_ENV === 'production';
const isTest = NODE_ENV === 'test';

const DEV_JWT_SECRET = 'localfix-dev-secret-change-me-in-production';
const JWT_SECRET = process.env.JWT_SECRET || DEV_JWT_SECRET;
if (isProd && JWT_SECRET === DEV_JWT_SECRET) {
  throw new Error('JWT_SECRET must be set to a long random value in production.');
}

const hasSmtp = Boolean(process.env.SMTP_HOST);

function flag(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}

const PORT = Number(process.env.PORT) || 5000;

export const env = {
  NODE_ENV,
  isProd,
  isTest,
  PORT,
  MONGO_URI: process.env.MONGO_URI || '',
  DB_NAME: process.env.DB_NAME || 'localfix',
  LOCAL_DB_PORT: Number(process.env.LOCAL_DB_PORT) || 27031,
  LOCAL_DB_PATH: path.resolve(SERVER_ROOT, process.env.LOCAL_DB_PATH || '.data/db'),
  JWT_SECRET,
  SESSION_HOURS: Number(process.env.SESSION_HOURS) || 12,
  APP_URL_SET: Boolean(process.env.APP_URL),
  APP_URL: (process.env.APP_URL || (isProd ? `http://localhost:${PORT}` : 'http://localhost:5173')).replace(/\/$/, ''),
  UPLOAD_DIR: path.resolve(SERVER_ROOT, process.env.UPLOAD_DIR || 'uploads'),
  PRIVATE_UPLOAD_DIR: path.resolve(SERVER_ROOT, process.env.PRIVATE_UPLOAD_DIR || 'uploads-private'),
  CLIENT_DIST: path.resolve(PROJECT_ROOT, 'client', 'dist'),
  SEED_ASSETS: path.resolve(SERVER_ROOT, 'seed-assets'),
  SEED_PRIVATE: path.resolve(SERVER_ROOT, 'seed-private'),
  AUTO_SEED: flag('AUTO_SEED', true),
  // Password for the seeded admin account in production (the published demo password is used only in development).
  SEED_ADMIN_PASSWORD: process.env.SEED_ADMIN_PASSWORD || '',
  hasSmtp,
  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: Number(process.env.SMTP_PORT) || 587,
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  MAIL_FROM: process.env.MAIL_FROM || 'LocalFix <no-reply@localfix.test>',
  // Email verification is enforced when mail can actually be delivered, or always in development
  // (where the verification link is shown on screen instead of emailed).
  REQUIRE_EMAIL_VERIFICATION: flag('REQUIRE_EMAIL_VERIFICATION', hasSmtp || !isProd),
  // Dev-only convenience: return verification/reset links in API responses. Never enabled in production.
  EXPOSE_DEV_LINKS: !isProd,
  // Per-IP rate limits. Off in tests; benchmarks turn them off too (one load generator = one IP).
  RATE_LIMITS: flag('RATE_LIMITS', !isTest),

  // --- Third-party APIs (all keyless and optional; see src/integrations) ---
  // Master switch for outbound calls. Off in tests so the suite never depends on the internet.
  EXTERNAL_APIS: flag('EXTERNAL_APIS', !isTest),
  PHOTON_URL: process.env.PHOTON_URL || 'https://photon.komoot.io',
  NOMINATIM_URL: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  // Google Maps Platform key (optional). When set, Google handles address search and reverse geocoding;
  // OpenStreetMap stays as the automatic fallback. Server-side only, never sent to the browser.
  GOOGLE_MAPS_API_KEY: isTest ? '' : process.env.GOOGLE_MAPS_API_KEY || '',
  OSRM_URL: process.env.OSRM_URL || 'https://router.project-osrm.org',
  OPEN_METEO_URL: process.env.OPEN_METEO_URL || 'https://api.open-meteo.com',
  // Identifies this app to OpenStreetMap services, as their usage policy requires.
  OUTBOUND_USER_AGENT: process.env.OUTBOUND_USER_AGENT || 'LocalFix/2.0 (CS 313 Web Engineering student project)',

  // --- AI request assistant (optional). Without a key the built-in rule engine answers instead. ---
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
  AI_MODEL: process.env.AI_MODEL || 'claude-opus-5-5',
  // Azure OpenAI (optional, tried first): reads the customer's photos too. Needs a vision-capable
  // deployment such as gpt-4o or gpt-4.1. Endpoint looks like https://<resource>.openai.azure.com
  AZURE_OPENAI_ENDPOINT: isTest ? '' : process.env.AZURE_OPENAI_ENDPOINT || '',
  AZURE_OPENAI_API_KEY: isTest ? '' : process.env.AZURE_OPENAI_API_KEY || '',
  AZURE_OPENAI_DEPLOYMENT: process.env.AZURE_OPENAI_DEPLOYMENT || '',
  AZURE_OPENAI_API_VERSION: process.env.AZURE_OPENAI_API_VERSION || '2024-10-21',

  // --- Sign in with Google (optional). The button appears only when a client id is set. ---
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',

  // --- Web Push (optional). Without keys a VAPID key pair is generated once and stored in the database. ---
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || '',
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || '',
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || 'mailto:support@localfix.test',

  // --- Observability ---
  // pino level: fatal, error, warn, info, debug, trace or silent. Defaults to info in production, debug in development.
  LOG_LEVEL: process.env.LOG_LEVEL || '',
  // When set, GET /metrics requires "Authorization: Bearer <token>". Always set it in production.
  METRICS_TOKEN: process.env.METRICS_TOKEN || '',
  // Sentry error tracking (optional). Off unless a DSN is configured; never on in tests.
  SENTRY_DSN: isTest ? '' : process.env.SENTRY_DSN || '',
  SENTRY_TRACES_SAMPLE_RATE: Number(process.env.SENTRY_TRACES_SAMPLE_RATE) || 0,

  // --- Payments: the built-in sandbox gateway approves every top-up instantly (no money changes hands).
  // On by default in development and tests; OFF in production, where it would let anyone mint wallet
  // balance and withdraw it as a provider. Set SANDBOX_PAYMENTS=true only on a demo deployment.
  SANDBOX_PAYMENTS: flag('SANDBOX_PAYMENTS', !isProd),

  // --- Payments: Stripe Checkout for card top-ups (optional; sandbox gateway when unset) ---
  STRIPE_SECRET_KEY: isTest ? '' : process.env.STRIPE_SECRET_KEY || '',
  STRIPE_WEBHOOK_SECRET: isTest ? '' : process.env.STRIPE_WEBHOOK_SECRET || '',

  // --- Payments: PayFast Pakistan hosted checkout (cards, JazzCash, Easypaisa, bank; optional) ---
  PAYFAST_MERCHANT_ID: isTest ? '' : process.env.PAYFAST_MERCHANT_ID || '',
  PAYFAST_SECURED_KEY: isTest ? '' : process.env.PAYFAST_SECURED_KEY || '',
  PAYFAST_MERCHANT_NAME: process.env.PAYFAST_MERCHANT_NAME || 'LocalFix',
  // UAT (sandbox) by default; live is https://ipg1.apps.net.pk (confirm with PayFast).
  PAYFAST_BASE_URL: (process.env.PAYFAST_BASE_URL || 'https://ipguat.apps.net.pk').replace(/\/$/, ''),

  // --- SMS: Twilio Verify for phone numbers (optional; development codes when unset) ---
  TWILIO_ACCOUNT_SID: isTest ? '' : process.env.TWILIO_ACCOUNT_SID || '',
  TWILIO_AUTH_TOKEN: isTest ? '' : process.env.TWILIO_AUTH_TOKEN || '',
  TWILIO_VERIFY_SERVICE_SID: isTest ? '' : process.env.TWILIO_VERIFY_SERVICE_SID || '',
};
