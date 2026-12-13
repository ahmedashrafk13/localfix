// Type-ahead suggestions: providers (public), open requests and areas (members only) and common
// request titles (public). Answers are short, respect privacy rules and put prefix matches first.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

const { login, request, startApp, stopApp } = await import('./helpers.js');
const { ServiceRequest, User } = await import('../src/models/index.js');
const { COMMON_TITLES } = await import('../src/routes/suggest.js');

let app;
before(async () => {
  app = await startApp();
});
after(stopApp);

describe('suggestions', () => {
  test('providers: verified only, matched by name or service, at most 6', async () => {
    const tariq = await User.findOne({ email: 'tariq@localfix.test' }).lean();
    const byName = await request(app).get(`/api/suggest/providers?q=${encodeURIComponent(tariq.name.slice(0, 4))}`);
    assert.equal(byName.status, 200);
    assert.ok(byName.body.items.some((p) => p.id === tariq._id.toString()));

    const byService = await request(app).get('/api/suggest/providers?q=plumb');
    assert.ok(byService.body.items.length > 0 && byService.body.items.length <= 6);
    assert.ok(byService.body.items.every((p) => Array.isArray(p.categories)));
    // Moin's verification is pending in the seed, so he is never suggested.
    assert.ok(!(await request(app).get('/api/suggest/providers?q=Moin')).body.items.some((p) => p.name === 'Moin Akram'));

    assert.equal((await request(app).get('/api/suggest/providers?q=a')).status, 400, 'one letter is too short');
  });

  test('requests: members only, open requests and matching areas', async () => {
    assert.equal((await request(app).get('/api/suggest/requests?q=leak')).status, 401);

    const member = await login('tariq@localfix.test');
    const open = await ServiceRequest.findOne({ status: 'open', removed: false }).lean();
    const word = open.title.split(' ').find((w) => w.length >= 4);
    const res = await member.get(`/api/suggest/requests?q=${encodeURIComponent(word)}`);
    assert.equal(res.status, 200);
    assert.ok(res.body.requests.some((r) => r.id === open._id.toString()));
    assert.ok(
      res.body.requests.every((r) => !('address' in r)),
      'never the exact address'
    );

    const areas = (await member.get('/api/suggest/requests?q=Blue')).body.areas;
    assert.deepEqual(areas[0], { city: 'Islamabad', area: 'Blue Area' });
  });

  test('titles: per service, every typed word must match, prefix matches first', async () => {
    const all = await request(app).get('/api/suggest/titles?category=plumbing');
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.items, COMMON_TITLES.plumbing.slice(0, 8));

    const typed = (await request(app).get('/api/suggest/titles?category=plumbing&q=tap')).body.items;
    assert.ok(typed.length > 0 && typed.every((t) => /tap/i.test(t)));

    const multi = (await request(app).get('/api/suggest/titles?q=AC%20not')).body.items;
    assert.ok(multi.length > 0 && multi.every((t) => /ac/i.test(t) && /not/i.test(t)));
    assert.match(multi[0], /^AC not/i, 'a title that starts with the text comes first');

    const cat = (await request(app).get('/api/categories')).body.items.find((c) => c.slug === 'painting');
    assert.deepEqual((await request(app).get(`/api/suggest/titles?category=${cat.id}`)).body.items, COMMON_TITLES.painting);
  });
});
