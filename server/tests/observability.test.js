// Tests for operations features: liveness and readiness probes, Prometheus metrics (format,
// route-template labels, business counters, token protection), request ids and log redaction.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { H, app, login, request, startApp, stopApp } from './helpers.js';

const { env } = await import('../src/config/env.js');
const { default: mongoose } = await import('mongoose');

before(startApp);
after(stopApp);

describe('health probes', () => {
  test('liveness is 200 and reports the database without failing on it', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.database, 'connected');
    assert.equal(typeof res.body.uptime, 'number');
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  test('readiness is 200 while the database is connected', async () => {
    const res = await request(app).get('/api/ready');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ready: true, database: 'connected' });
  });

  test('readiness is 503 when the database is not connected, liveness stays 200', async () => {
    // Simulate an outage without tearing down the shared connection.
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(mongoose.connection), 'readyState');
    Object.defineProperty(mongoose.connection, 'readyState', { configurable: true, get: () => 0 });
    try {
      const ready = await request(app).get('/api/v1/ready');
      assert.equal(ready.status, 503);
      assert.equal(ready.body.ready, false);
      const live = await request(app).get('/api/health');
      assert.equal(live.status, 200);
      assert.equal(live.body.database, 'disconnected');
    } finally {
      delete mongoose.connection.readyState;
      if (desc) assert.equal(mongoose.connection.readyState, 1);
    }
  });

  test('every response carries a request id, including errors', async () => {
    const res = await request(app).get('/api/no-such-route');
    assert.equal(res.status, 404);
    assert.match(res.headers['x-request-id'], /^[\w.-]{8,64}$/);
  });
});

describe('metrics', () => {
  test('serves Prometheus text with HTTP latency labelled by route template, not raw URL', async () => {
    const providers = (await request(app).get('/api/providers?category=plumbing')).body.items;
    await request(app).get('/api/categories');
    await request(app).get(`/api/providers/${providers[0].id}`);
    // A 404 thrown inside a route keeps its full template (Express resets baseUrl on errors).
    await request(app).get('/api/v1/providers/000000000000000000000000');
    const res = await request(app).get('/metrics');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^text\/plain/);
    assert.match(res.text, /# TYPE localfix_http_request_duration_seconds histogram/);
    assert.match(res.text, /localfix_http_request_duration_seconds_count\{[^}]*route="\/api\/categories"[^}]*status_code="200"/);
    // Ids and query strings must never become label values.
    assert.match(res.text, /route="\/api\/providers\/:id",status_code="200"/);
    assert.match(res.text, /route="\/api\/providers\/:id",status_code="404"/);
    assert.doesNotMatch(res.text, /route="[^"]*[0-9a-f]{24}/);
    assert.doesNotMatch(res.text, /route="[^"]*\?/);
  });

  test('counts posted requests and offers as business metrics', async () => {
    const before = await metricValue('localfix_requests_created_total');
    const customer = await login('faisal@localfix.test');
    const plumbing = (await request(app).get('/api/categories')).body.items.find((c) => c.slug === 'plumbing');
    const res = await customer
      .post('/api/requests')
      .set(H)
      .field(
        'data',
        JSON.stringify({
          categoryId: plumbing.id,
          title: 'Kitchen tap leaking from the base',
          description: 'The kitchen mixer leaks from its base whenever it is turned on and the cabinet below gets wet.',
          city: 'Islamabad',
          area: 'E-11',
          address: 'House 3, Street 7, E-11/2',
          lat: 33.699,
          lng: 72.974,
          urgency: 'flexible',
        })
      );
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(await metricValue('localfix_requests_created_total'), before + 1);
    const text = (await request(app).get('/metrics')).text;
    assert.match(text, /# TYPE localfix_offers_created_total counter/);
    assert.match(text, /# TYPE localfix_payments_total counter/);
    assert.match(text, /# TYPE localfix_socket_connections gauge/);
  });

  test('requires the bearer token when METRICS_TOKEN is set', async () => {
    env.METRICS_TOKEN = 'test-metrics-token-1234';
    try {
      const none = await request(app).get('/metrics');
      assert.equal(none.status, 401);
      assert.match(none.headers['www-authenticate'], /Bearer/);
      const wrong = await request(app).get('/metrics').set('Authorization', 'Bearer nope');
      assert.equal(wrong.status, 401);
      const ok = await request(app).get('/metrics').set('Authorization', 'Bearer test-metrics-token-1234');
      assert.equal(ok.status, 200);
    } finally {
      env.METRICS_TOKEN = '';
    }
  });
});

describe('logging', () => {
  test('the logger redacts credentials and cookies', async () => {
    const { default: pino } = await import('pino');
    const { REDACT_PATHS } = await import('../src/utils/logger.js');
    const lines = [];
    // The app's own redaction rules, written to an in-memory stream instead of stdout.
    const probe = pino({ redact: { paths: REDACT_PATHS, censor: '[redacted]' } }, { write: (l) => lines.push(JSON.parse(l)) });
    probe.info({ req: { headers: { authorization: 'Bearer secret', cookie: 'lf_session=abc' } }, body: { password: 'hunter2', token: 't' } }, 'x');
    assert.equal(lines[0].req.headers.authorization, '[redacted]');
    assert.equal(lines[0].req.headers.cookie, '[redacted]');
    assert.equal(lines[0].body.password, '[redacted]');
    assert.equal(lines[0].body.token, '[redacted]');
  });
});

async function metricValue(name) {
  const text = (await request(app).get('/metrics')).text;
  const line = text.split('\n').find((l) => l.startsWith(`${name} `) || l.startsWith(`${name}{`));
  return line ? Number(line.trim().split(' ').pop()) : 0;
}
