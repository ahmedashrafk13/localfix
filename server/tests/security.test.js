// Regression tests for the December 2026 security audit (see SECURITY_AUDIT.md in the project root).
// Each test replays an attack that worked before the fix and checks it is now refused, and that the
// legitimate request still works.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

const { H, login, request, startApp, stopApp } = await import('./helpers.js');
const { Payment, Promo, Transaction, User } = await import('../src/models/index.js');
const { env } = await import('../src/config/env.js');
const { setAssistantClient } = await import('../src/services/assistant.js');
const { setGoogleVerifier } = await import('../src/services/google.js');
const { totpAt } = await import('../src/utils/totp.js');

let app;
let plumbing;
let providerEmail;
let seq = 0;

before(async () => {
  app = await startApp();
  plumbing = (await request(app).get('/api/categories')).body.items.find((c) => c.slug === 'plumbing');
  const p = await User.findOne({ role: 'provider', status: 'active', 'provider.verification.status': 'verified', 'provider.categories': plumbing.id }).select(
    'email'
  );
  providerEmail = p.email;
});
after(stopApp);

async function newCustomer() {
  seq += 1;
  const agent = request.agent(app);
  const email = `sec${seq}@localfix.test`;
  const res = await agent
    .post('/api/auth/register')
    .set(H)
    .send({ name: `Sec Tester ${seq}`, email, phone: '0300 5556677', password: 'Secure123', role: 'customer', city: 'Islamabad', area: 'F-7' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const token = new URL(res.body.devLink).searchParams.get('token');
  assert.equal((await agent.post('/api/auth/verify-email').set(H).send({ token })).status, 200);
  return { agent, email, id: res.body.user.id };
}

/** A fresh customer with `funds` in the wallet who has hired the seeded plumber for `price`. */
async function hiredJob({ funds = 10_000, price = 3000 } = {}) {
  const customer = await newCustomer();
  if (funds) assert.equal((await customer.agent.post('/api/wallet/topup').set(H).send({ amount: funds, method: 'card' })).status, 201);
  const posted = await customer.agent
    .post('/api/requests')
    .set(H)
    .field(
      'data',
      JSON.stringify({
        categoryId: plumbing.id,
        title: 'Kitchen sink is leaking',
        description: 'Water leaks from the joint under the kitchen sink whenever the tap runs.',
        city: 'Islamabad',
        area: 'F-7',
        lat: 33.72,
        lng: 73.05,
        urgency: 'today',
      })
    );
  assert.equal(posted.status, 201, JSON.stringify(posted.body));
  const requestId = posted.body.request.id;
  const provider = await login(providerEmail);
  const offer = await provider
    .post(`/api/requests/${requestId}/offers`)
    .set(H)
    .send({ price, etaMinutes: 60, details: 'Replace the washer and reseal the joint.', warrantyDays: 30 });
  assert.equal(offer.status, 201, JSON.stringify(offer.body));
  assert.equal((await customer.agent.post(`/api/offers/${offer.body.offer.id}/accept`).set(H)).status, 200);
  return { customer, provider, requestId };
}

const balance = async (agent) => (await agent.get('/api/wallet')).body.balance;
const ledgerSum = async (userId, type) => (await Transaction.find({ user: userId, type }).lean()).reduce((s, t) => s + t.amount, 0);

describe('two-step verification', () => {
  test('the 2FA ticket from step one is not a session token (bearer, cookie or socket)', async () => {
    const { agent, email } = await newCustomer();
    const setup = await agent.post('/api/auth/2fa/setup').set(H);
    assert.equal(
      (
        await agent
          .post('/api/auth/2fa/enable')
          .set(H)
          .send({ code: totpAt(setup.body.secret) })
      ).status,
      200
    );

    const step1 = await request(app).post('/api/auth/login').set(H).send({ email, password: 'Secure123' });
    assert.equal(step1.body.twoFactorRequired, true);
    const { ticket } = step1.body;

    // Attack: skip the code and present the ticket as if it were a session.
    const asBearer = await request(app).get('/api/wallet').set('Authorization', `Bearer ${ticket}`);
    assert.equal(asBearer.status, 401, 'a password-only ticket must not open the account');
    const asCookie = await request(app).get('/api/auth/me').set('Cookie', `lf_session=${ticket}`);
    assert.equal(asCookie.body.user ?? null, null);
    const { verifySession } = await import('../src/utils/tokens.js');
    assert.throws(() => verifySession(ticket), 'the socket handshake uses verifySession too');

    // The real second step still works.
    const ok = await request(app)
      .post('/api/auth/2fa/verify')
      .set(H)
      .send({ ticket, code: totpAt(setup.body.secret) });
    assert.equal(ok.status, 200);
  });

  test('wrong codes are limited per account, not just per IP', async () => {
    const { agent, email } = await newCustomer();
    const setup = await agent.post('/api/auth/2fa/setup').set(H);
    await agent
      .post('/api/auth/2fa/enable')
      .set(H)
      .send({ code: totpAt(setup.body.secret) });
    const { ticket } = (await request(app).post('/api/auth/login').set(H).send({ email, password: 'Secure123' })).body;

    env.RATE_LIMITS = true;
    try {
      const statuses = [];
      // Each attempt "comes from" a different address, as a botnet would.
      for (let i = 0; i < 7; i += 1) {
        const res = await request(app)
          .post('/api/auth/2fa/verify')
          .set(H)
          .set('X-Forwarded-For', `198.51.100.${i + 1}`)
          .send({ ticket, code: String(100000 + i) });
        statuses.push(res.status);
      }
      assert.ok(statuses.includes(429), `expected a 429 among ${statuses}`);
    } finally {
      env.RATE_LIMITS = false;
    }
  });
});

describe('account recovery and linking', () => {
  after(() => setGoogleVerifier(null));

  test('a password reset does not skip two-step verification', async () => {
    const { agent, email } = await newCustomer();
    const setup = await agent.post('/api/auth/2fa/setup').set(H);
    await agent
      .post('/api/auth/2fa/enable')
      .set(H)
      .send({ code: totpAt(setup.body.secret) });
    const forgot = await request(app).post('/api/auth/forgot-password').set(H).send({ email });
    const token = new URL(forgot.body.devLink).searchParams.get('token');

    const reset = await request(app).post('/api/auth/reset-password').set(H).send({ token, password: 'Another123' });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.user, null, 'the email link alone must not sign in a 2FA account');
    assert.equal(reset.body.twoFactorRequired, true);
    assert.ok(!(reset.headers['set-cookie'] || []).some((c) => c.startsWith('lf_session=') && !c.startsWith('lf_session=;')), 'no session cookie');
    const login2 = await request(app).post('/api/auth/login').set(H).send({ email, password: 'Another123' });
    assert.equal(login2.body.twoFactorRequired, true, 'the new password works, then the code is asked');
  });

  test('Google sign-in wipes a password planted by an unverified sign-up with the same email', async () => {
    // Attacker registers the victim's address first and never verifies it.
    const victimEmail = 'victim.pre@example.com';
    const planted = await request(app)
      .post('/api/auth/register')
      .set(H)
      .send({ name: 'Not The Victim', email: victimEmail, phone: '0300 1112233', password: 'Attacker123', role: 'customer', city: 'Islamabad' });
    assert.equal(planted.status, 201);

    // The real owner later signs in with Google, which links to that account.
    setGoogleVerifier(async () => ({ sub: 'g-victim', email: victimEmail, email_verified: true, name: 'Real Owner' }));
    const owner = request.agent(app);
    assert.equal(
      (
        await owner
          .post('/api/auth/google')
          .set(H)
          .send({ credential: 'x'.repeat(40) })
      ).status,
      200
    );

    const attacker = await request(app).post('/api/auth/login').set(H).send({ email: victimEmail, password: 'Attacker123' });
    assert.equal(attacker.status, 401, 'the planted password must stop working');
    assert.equal((await owner.get('/api/wallet')).status, 200, 'the owner is signed in');
  });

  test('Google sign-in still asks for the code on a 2FA account, and an unverified Google email is refused', async () => {
    const { agent, email } = await newCustomer();
    const setup = await agent.post('/api/auth/2fa/setup').set(H);
    await agent
      .post('/api/auth/2fa/enable')
      .set(H)
      .send({ code: totpAt(setup.body.secret) });
    setGoogleVerifier(async () => ({ sub: `g-${email}`, email, email_verified: true, name: 'Two Factor' }));
    const res = await request(app)
      .post('/api/auth/google')
      .set(H)
      .send({ credential: 'x'.repeat(40) });
    assert.equal(res.body.twoFactorRequired, true);
    assert.ok(res.body.ticket);
    assert.equal(res.headers['set-cookie'], undefined, 'no session before the code');

    setGoogleVerifier(async () => ({ sub: 'g-unverified', email: 'someone@example.com', name: 'No Claim' }));
    assert.equal(
      (
        await request(app)
          .post('/api/auth/google')
          .set(H)
          .send({ credential: 'x'.repeat(40), role: 'customer' })
      ).status,
      401
    );
  });
});

describe('login brute force', () => {
  test('repeated wrong passwords for one account are cut off even from many IPs', async () => {
    const { email } = await newCustomer();
    env.RATE_LIMITS = true;
    try {
      const statuses = [];
      for (let i = 0; i < 12; i += 1) {
        const res = await request(app)
          .post('/api/auth/login')
          .set(H)
          .set('X-Forwarded-For', `203.0.113.${i + 1}`)
          .send({ email, password: `wrong-${i}` });
        statuses.push(res.status);
      }
      assert.equal(statuses.at(-1), 429, `expected the account to be throttled: ${statuses}`);
    } finally {
      env.RATE_LIMITS = false;
    }
  });
});

describe('escrow state changes are atomic', () => {
  test('complete and cancel fired together cannot both pay the provider and refund the customer', async () => {
    const { customer, provider, requestId } = await hiredJob();
    assert.equal((await customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' })).status, 201);
    const providerUser = await User.findOne({ email: providerEmail }).select('_id');
    const earningBefore = await ledgerSum(providerUser._id, 'earning');

    const [done, cancelled] = await Promise.all([
      customer.agent.post(`/api/requests/${requestId}/complete`).set(H),
      customer.agent.post(`/api/requests/${requestId}/cancel`).set(H).send({ reason: 'race' }),
    ]);
    const earned = (await ledgerSum(providerUser._id, 'earning')) - earningBefore;
    const refunded = await ledgerSum(customer.id, 'escrow_refund');
    assert.ok(!(earned > 0 && refunded > 0), `money was created: provider +${earned}, customer refund +${refunded}`);
    assert.equal([done.status, cancelled.status].filter((s) => s === 200).length, 1, `exactly one wins: ${done.status}/${cancelled.status}`);
    void provider;
  });

  test('a double "complete" releases escrow once', async () => {
    const { customer, requestId } = await hiredJob();
    await customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' });
    const providerUser = await User.findOne({ email: providerEmail }).select('_id');
    const before = await ledgerSum(providerUser._id, 'earning');
    await Promise.all([1, 2, 3].map(() => customer.agent.post(`/api/requests/${requestId}/complete`).set(H)));
    const payment = await Payment.findOne({ request: requestId }).lean();
    assert.equal((await ledgerSum(providerUser._id, 'earning')) - before, payment.amount - payment.fee);
  });

  test('paying from the wallet twice at once debits the customer once', async () => {
    const { customer, requestId } = await hiredJob({ funds: 10_000, price: 3000 });
    const results = await Promise.all([1, 2, 3].map(() => customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' })));
    assert.equal(results.filter((r) => r.status === 201).length, 1, results.map((r) => r.status).join(','));
    assert.equal(await balance(customer.agent), 7000);
  });

  test('a failed wallet payment (balance too low) can be retried after a top-up', async () => {
    const { customer, requestId } = await hiredJob({ funds: 0, price: 3000 });
    assert.equal((await customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' })).status, 402);
    await customer.agent.post('/api/wallet/topup').set(H).send({ amount: 5000, method: 'card' });
    assert.equal((await customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' })).status, 201);
    assert.equal(await balance(customer.agent), 2000);
  });

  test('a double tip charges once', async () => {
    const { customer, requestId } = await hiredJob();
    await customer.agent.post(`/api/requests/${requestId}/payment`).set(H).send({ method: 'wallet' });
    await customer.agent.post(`/api/requests/${requestId}/complete`).set(H);
    const before = await balance(customer.agent);
    const tips = await Promise.all([1, 2, 3].map(() => customer.agent.post(`/api/requests/${requestId}/tip`).set(H).send({ amount: 500 })));
    assert.equal(tips.filter((r) => r.status === 201).length, 1, tips.map((r) => r.status).join(','));
    assert.equal(await balance(customer.agent), before - 500);
  });

  test('a promo code with a usage limit cannot be over-redeemed by parallel payments', async () => {
    const admin = await login('admin@localfix.test', 'Admin@1234');
    const created = await admin.post('/api/admin/promos').set(H).send({ code: 'ONLYONE', kind: 'fixed', value: 200, usageLimit: 1 });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const jobs = await Promise.all([hiredJob(), hiredJob(), hiredJob()]);
    await Promise.all(jobs.map((j) => j.customer.agent.post(`/api/requests/${j.requestId}/payment`).set(H).send({ method: 'wallet', promoCode: 'ONLYONE' })));
    const promo = await Promo.findOne({ code: 'ONLYONE' }).lean();
    assert.equal(promo.used, 1);
    assert.equal(await Payment.countDocuments({ promoCode: 'ONLYONE' }), 1);
  });
});

describe('sandbox payments', () => {
  test('instant sandbox top-ups are refused when SANDBOX_PAYMENTS is off (the production default)', async () => {
    const { agent } = await newCustomer();
    env.SANDBOX_PAYMENTS = false;
    try {
      for (const method of ['card', 'jazzcash', 'easypaisa', 'bank']) {
        assert.equal((await agent.post('/api/wallet/topup').set(H).send({ amount: 5000, method })).status, 403, method);
      }
      assert.equal(await balance(agent), 0);
    } finally {
      env.SANDBOX_PAYMENTS = true;
    }
    assert.equal((await agent.post('/api/wallet/topup').set(H).send({ amount: 5000, method: 'card' })).status, 201);
  });
});

describe('paid AI assistant', () => {
  after(() => setAssistantClient(null));
  test('guests get the free rule engine; only members reach the paid model', async () => {
    let calls = 0;
    setAssistantClient({
      beta: {
        messages: {
          create: async () => {
            calls += 1;
            return {
              stop_reason: 'end_turn',
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    categorySlug: 'plumbing',
                    title: 'Leaking tap',
                    urgency: 'today',
                    questions: ['Where?'],
                    safetyNote: '',
                    confidence: 'high',
                  }),
                },
              ],
            };
          },
        },
      },
    });
    const guest = await request(app).post('/api/assistant/describe').set(H).send({ text: 'my kitchen tap is leaking badly' });
    assert.equal(guest.status, 200);
    assert.equal(guest.body.engine, 'rules');
    assert.equal(calls, 0, 'an anonymous caller must not spend paid AI credits');
    const { agent } = await newCustomer();
    const member = await agent.post('/api/assistant/describe').set(H).send({ text: 'my kitchen tap is leaking badly' });
    assert.equal(member.body.engine, 'claude');
    assert.equal(calls, 1);
  });
});

describe('metrics endpoint', () => {
  test('is not public in production when no METRICS_TOKEN is set', async () => {
    const prev = env.isProd;
    env.isProd = true;
    try {
      assert.equal((await request(app).get('/metrics')).status, 404);
    } finally {
      env.isProd = prev;
    }
    assert.equal((await request(app).get('/metrics')).status, 200, 'still open for local development');
  });
});
