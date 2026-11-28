// Optional error tracking with Sentry. Everything here is a no-op unless SENTRY_DSN is set,
// so the app has no dependency on a third-party account to run, test or demo.
import { env } from '../config/env.js';
import { log } from './logger.js';

let Sentry = null;

/** Strips anything that could identify a person before an event leaves the server. */
function scrub(event) {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    if (event.request.headers) {
      for (const h of ['authorization', 'cookie', 'x-forwarded-for', 'x-real-ip']) delete event.request.headers[h];
    }
    if (event.request.query_string) event.request.query_string = '[filtered]';
  }
  if (event.user) event.user = { id: event.user.id }; // keep only the opaque account id
  return event;
}

/** Call once at startup, before the app is created. */
export async function initSentry() {
  if (!env.SENTRY_DSN || Sentry) return false;
  try {
    Sentry = await import('@sentry/node');
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.NODE_ENV,
      release: process.env.RENDER_GIT_COMMIT || process.env.GIT_SHA || undefined,
      tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
      sendDefaultPii: false,
      beforeSend: scrub,
    });
    log('sentry').info('error tracking enabled');
    return true;
  } catch (err) {
    Sentry = null;
    log('sentry').warn({ err }, 'could not start Sentry; continuing without error tracking');
    return false;
  }
}

/** Reports an unexpected server error (5xx). `req` adds the correlation id and route as tags. */
export function captureServerError(err, req) {
  if (!Sentry) return;
  Sentry.withScope((scope) => {
    if (req?.id) scope.setTag('reqId', req.id);
    if (req) scope.setTag('route', `${req.method} ${req.baseUrl || ''}${req.route?.path || ''}`);
    if (req?.user?._id) scope.setUser({ id: String(req.user._id) });
    Sentry.captureException(err);
  });
}

export async function flushSentry(timeoutMs = 2000) {
  if (Sentry) await Sentry.flush(timeoutMs).catch(() => {});
}
