import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { loadUser } from './middleware/auth.js';
import { apiNotFound, errorHandler } from './middleware/error.js';
import { apiLimiter, requireAjaxHeader, sanitizeInput } from './middleware/security.js';
import api from './routes/index.js';
import { payfastIpn, payfastReturn, stripeWebhook } from './routes/webhooks.js';
import { httpLogger } from './utils/logger.js';
import { metricsHandler, metricsMiddleware } from './utils/metrics.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1); // correct client IPs and secure cookies behind Render/Railway/Nginx

  // Google's sign-in button is the only third-party script, and only when it is configured.
  const google = env.GOOGLE_CLIENT_ID ? ['https://accounts.google.com'] : [];
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", ...google.map((g) => `${g}/gsi/client`)],
          frameSrc: ["'self'", ...google.map((g) => `${g}/gsi/`)],
          // Leaflet and Motion set inline style attributes.
          styleSrc: ["'self'", "'unsafe-inline'", ...google.map((g) => `${g}/gsi/style`)],
          imgSrc: [
            "'self'",
            'data:',
            'blob:',
            'https://tile.openstreetmap.org',
            'https://*.tile.openstreetmap.org',
            ...(google.length ? ['https://*.googleusercontent.com'] : []),
          ],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:', ...google.map((g) => `${g}/gsi/`)],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          // The PayFast checkout is a form POST to PayFast's host.
          formAction: ["'self'", env.PAYFAST_BASE_URL],
          upgradeInsecureRequests: env.isProd ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
      // Google's sign-in popup must be able to message this page back.
      crossOriginOpenerPolicy: { policy: google.length ? 'same-origin-allow-popups' : 'same-origin' },
      strictTransportSecurity: env.isProd,
    })
  );
  app.use(compression());

  // Correlation id: echoed on every response and included in error bodies and server logs,
  // so one failing request can be traced end to end. A caller-supplied id is kept if it is sane.
  app.use((req, res, next) => {
    const incoming = req.get('x-request-id');
    req.id = incoming && /^[\w.-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
  });
  // Structured request log (pino) keyed by the same id, and latency metrics by route template.
  app.use(httpLogger);
  app.use(metricsMiddleware);

  // Prometheus scrape endpoint. Outside /api so it skips the API rate limit and CSRF header check;
  // protected by METRICS_TOKEN when that is set.
  app.get('/metrics', metricsHandler);

  // Payment provider webhooks need the exact raw body to verify the signature, so they are mounted
  // before the JSON parser and outside /api (no session cookie, no AJAX header, signed instead).
  app.post('/webhooks/stripe', express.raw({ type: 'application/json', limit: '1mb' }), stripeWebhook);

  // The photo assistant carries up to three downsized photos; everything else keeps the small limit.
  app.use('/api/assistant/describe', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '200kb' }));
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use(cookieParser());

  // PayFast callbacks: form-encoded or query string, verified by validation_hash, outside /api.
  app.all('/webhooks/payfast', payfastIpn);
  app.all('/payments/payfast/return', payfastReturn);
  app.use(sanitizeInput);

  // Public uploads (re-encoded WebP images). Verification documents live elsewhere and are never served here.
  fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });
  // Sample-data photos ship with the repository, so they survive redeploys on hosts with ephemeral disks.
  app.use('/uploads/seed', express.static(env.SEED_ASSETS, { maxAge: '30d', fallthrough: false }));
  app.use(
    '/uploads',
    express.static(env.UPLOAD_DIR, {
      maxAge: '30d',
      immutable: true,
      fallthrough: false,
      setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
    })
  );

  // The API is versioned: /api/v1 is the stable contract, /api is an alias the web client uses.
  app.use(['/api/v1', '/api'], apiLimiter, requireAjaxHeader, loadUser, api);
  app.use('/api', apiNotFound);

  // Production: serve the built React app and let the client-side router handle deep links.
  if (fs.existsSync(path.join(env.CLIENT_DIST, 'index.html'))) {
    app.use(
      express.static(env.CLIENT_DIST, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          // The browser must always re-check the service worker, or an update could never roll out.
          if (path.basename(filePath) === 'sw.js') res.setHeader('Cache-Control', 'no-cache');
        },
      })
    );
    app.get(/^\/(?!api\/|uploads\/|socket\.io\/).*/, (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(env.CLIENT_DIST, 'index.html'));
    });
  } else {
    app.get('/', (req, res) => {
      res.type('text').send('LocalFix API is running. Start the React client with "npm run dev" from the project root, or build it with "npm run build".');
    });
  }

  app.use(errorHandler);
  return app;
}
