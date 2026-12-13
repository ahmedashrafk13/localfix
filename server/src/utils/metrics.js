// Prometheus metrics (prom-client), served at GET /metrics.
// Labels are deliberately low-cardinality: HTTP routes are recorded by their template
// ("/api/requests/:id"), never the raw URL, so ids cannot explode the series count.
import crypto from 'node:crypto';
import client from 'prom-client';
import { env } from '../config/env.js';

export const registry = new client.Registry();
registry.setDefaultLabels({ service: 'localfix-api' });
// Process CPU, memory, event-loop lag, GC and handle counts.
if (!env.isTest) client.collectDefaultMetrics({ register: registry, prefix: 'localfix_' });

export const httpDuration = new client.Histogram({
  name: 'localfix_http_request_duration_seconds',
  help: 'HTTP request latency by method, route template and status code.',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [registry],
});

export const requestsCreated = new client.Counter({
  name: 'localfix_requests_created_total',
  help: 'Service requests posted by customers.',
  registers: [registry],
});

export const offersCreated = new client.Counter({
  name: 'localfix_offers_created_total',
  help: 'Offers sent by providers (first offer per provider per request).',
  registers: [registry],
});

export const paymentEvents = new client.Counter({
  name: 'localfix_payments_total',
  help: 'Payment lifecycle events: held (escrow captured), released, refunded, cash_due, cash_paid.',
  labelNames: ['event'],
  registers: [registry],
});

export const socketConnections = new client.Gauge({
  name: 'localfix_socket_connections',
  help: 'Open Socket.IO connections on this instance.',
  registers: [registry],
});

/**
 * Remembers the mount path (e.g. "/api/requests") just before a router runs. Express resets
 * req.baseUrl when an error leaves the router, so reading it at "finish" would lose the prefix.
 */
export function markRouteBase(req, res, next) {
  req.metricsBase = req.baseUrl;
  next();
}

/** Route template for a finished request, e.g. "/api/requests/:id". */
function routeLabel(req, res) {
  if (req.route?.path) {
    const base = (req.metricsBase ?? req.baseUrl ?? '').replace(/^\/api\/v1(?=\/|$)/, '/api');
    if (typeof req.route.path !== 'string') return 'spa'; // the client-side router fallback
    const path = req.route.path;
    return `${base}${path === '/' && base ? '' : path}` || '/';
  }
  if (res.statusCode === 404) return 'unmatched';
  if (/^\/(assets|uploads)\//.test(req.path)) return 'static';
  return 'other';
}

/** Express middleware: times every request and records it when the response finishes. */
export function metricsMiddleware(req, res, next) {
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    end({ method: req.method, route: routeLabel(req, res), status_code: String(res.statusCode) });
  });
  next();
}

/** Constant-time comparison, so the token cannot be guessed byte by byte from response timing. */
function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * GET /metrics handler. When METRICS_TOKEN is set a matching Bearer token is required, so the
 * endpoint can sit on the public internet. Without a token it is open in development only.
 */
export async function metricsHandler(req, res) {
  // In production the endpoint exists only when it is protected.
  if (!env.METRICS_TOKEN && env.isProd) return res.status(404).type('text').send('Not found');
  if (env.METRICS_TOKEN) {
    const given = (req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!sameSecret(given, env.METRICS_TOKEN)) {
      res.set('WWW-Authenticate', 'Bearer realm="metrics"');
      return res.status(401).type('text').send('Unauthorized');
    }
  }
  res.set('Cache-Control', 'no-store');
  res.type(registry.contentType).send(await registry.metrics());
}
