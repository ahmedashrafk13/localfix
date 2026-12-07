// Live provider tracking: only the hired provider can share a position, only while on the way; the
// customer gets the ETA, a one-time "about 5 minutes away" notification, and the position is deleted
// on arrival. Outbound calls are off in tests, so ETAs come from the straight-line estimate.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const { H, login, request, startApp, stopApp } = await import('./helpers.js');
const { LiveLocation, Notification, User } = await import('../src/models/index.js');

let app;
let plumbing;
let plumbers;

before(async () => {
  app = await startApp();
  plumbing = (await request(app).get('/api/categories')).body.items.find((c) => c.slug === 'plumbing');
  const docs = await User.find({ role: 'provider', status: 'active', 'provider.verification.status': 'verified', 'provider.categories': plumbing.id })
    .select('email')
    .limit(2);
  plumbers = docs.map((d) => d.email);
});
after(stopApp);

const JOB = { lat: 33.72, lng: 73.05 };

async function hiredJob() {
  const customer = await login('ayesha@localfix.test');
  const provider = await login(plumbers[0]);
  const created = await customer
    .post('/api/requests')
    .set(H)
    .field(
      'data',
      JSON.stringify({
        categoryId: plumbing.id,
        title: 'Kitchen tap leaking badly',
        description: 'The kitchen mixer tap leaks from the base whenever it is turned on.',
        city: 'Islamabad',
        area: 'F-7',
        address: 'House 3, Street 9',
        ...JOB,
        urgency: 'today',
      })
    );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.request.id;
  const offer = await provider
    .post(`/api/requests/${id}/offers`)
    .set(H)
    .send({ price: 2500, etaMinutes: 45, details: 'Replace the cartridge and reseal the base.', warrantyDays: 30 });
  assert.equal((await customer.post(`/api/offers/${offer.body.offer.id}/accept`).set(H)).status, 200);
  return { id, customer, provider };
}

describe('live provider tracking', () => {
  test('a position is accepted only from the hired provider while on the way', async () => {
    const { id, customer, provider } = await hiredJob();
    const fix = { lat: 33.7, lng: 73.0, accuracy: 12 };
    assert.equal((await provider.post(`/api/requests/${id}/location`).set(H).send(fix)).status, 409, 'not on the way yet');
    assert.equal((await customer.post(`/api/requests/${id}/location`).set(H).send(fix)).status, 403);
    const other = await login(plumbers[1]);
    assert.equal((await other.get(`/api/requests/${id}/location`)).status, 403, 'strangers cannot see it');

    await provider.post(`/api/requests/${id}/progress`).set(H).send({ step: 'on_the_way' });
    assert.equal((await provider.post(`/api/requests/${id}/location`).set(H).send({ lat: 200, lng: 73 })).status, 400);
    assert.equal((await customer.get(`/api/requests/${id}/location`)).body.live, null, 'nothing shared yet');
  });

  test('the customer sees the ETA shrink, is told once when close, and the position is gone on arrival', async () => {
    const { id, customer, provider } = await hiredJob();
    await provider.post(`/api/requests/${id}/progress`).set(H).send({ step: 'on_the_way' });
    const send = (lat, lng) => provider.post(`/api/requests/${id}/location`).set(H).send({ lat, lng, accuracy: 10, heading: 45 });

    const far = await send(33.69, 73.0); // ~5.6 km away
    assert.equal(far.status, 200);
    assert.equal(far.body.live.etaSource, 'estimate');
    assert.ok(far.body.live.etaMin > 10, `far ETA ${far.body.live.etaMin}`);
    assert.equal(far.body.live.nearby, false);

    const seen = await customer.get(`/api/requests/${id}/location`);
    assert.deepEqual([seen.body.live.lat, seen.body.live.lng, seen.body.live.heading], [33.69, 73.0, 45]);

    const before = await Notification.countDocuments({ title: /min away/ });
    const close = await send(33.716, 73.047); // ~0.5 km
    assert.ok(close.body.live.etaMin <= 5, `close ETA ${close.body.live.etaMin}`);
    await send(33.718, 73.049);
    assert.equal(await Notification.countDocuments({ title: /min away/ }), before + 1, 'the "almost there" note is sent once');

    const outside = await send(33.7201, 73.0502);
    assert.equal(outside.body.live.nearby, true);
    assert.equal(outside.body.live.etaMin, 1);

    await provider.post(`/api/requests/${id}/progress`).set(H).send({ step: 'arrived' });
    assert.equal((await customer.get(`/api/requests/${id}/location`)).body.live, null);
    assert.equal(await LiveLocation.countDocuments({ request: id }), 0, 'no location is kept after arrival');
    assert.equal((await send(33.72, 73.05)).status, 409);
  });
});
