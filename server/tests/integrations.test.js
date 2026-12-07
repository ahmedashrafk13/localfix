// Third-party integrations with real side effects: Stripe Checkout card top-ups (session, return
// confirmation, signed webhook, idempotency) and SMS phone verification (Twilio Verify seam).
// Stripe and Twilio are replaced by in-process fakes with the same shape; nothing leaves the machine.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, test } from 'node:test';

const { H, login, request, startApp, stopApp } = await import('./helpers.js');
const { env } = await import('../src/config/env.js');
const { ProcessedEvent, Transaction, User } = await import('../src/models/index.js');
const { setStripeClient } = await import('../src/integrations/stripe.js');
const { setSmsVerifier, toE164Pk } = await import('../src/integrations/twilio.js');
const { setPayfastConfig, setPayfastFetch, validationHash } = await import('../src/integrations/payfast.js');
const { PayfastOrder } = await import('../src/models/index.js');

let app;
before(async () => {
  app = await startApp();
});
after(async () => {
  setStripeClient(null);
  setSmsVerifier(null);
  await stopApp();
});

/** A fake Stripe client: sessions live in memory; a signature is valid when it equals "valid". */
function fakeStripe() {
  const sessions = new Map();
  return {
    sessions,
    checkout: {
      sessions: {
        async create(params) {
          const id = `cs_test_${crypto.randomBytes(12).toString('hex')}`;
          const s = {
            id,
            url: `https://checkout.stripe.com/c/pay/${id}`,
            metadata: params.metadata,
            client_reference_id: params.client_reference_id,
            amount_total: params.line_items[0].price_data.unit_amount,
            currency: params.line_items[0].price_data.currency,
            success_url: params.success_url,
            payment_status: 'unpaid',
            status: 'open',
          };
          sessions.set(id, s);
          return s;
        },
        async retrieve(id) {
          const s = sessions.get(id);
          if (!s) throw Object.assign(new Error('No such checkout session'), { statusCode: 404 });
          return s;
        },
      },
    },
    webhooks: {
      constructEvent(raw, signature) {
        if (signature !== 'valid') throw new Error('No signatures found matching the expected signature for payload');
        return JSON.parse(Buffer.isBuffer(raw) ? raw.toString('utf8') : raw);
      },
    },
  };
}

const balance = async (agent) => (await agent.get('/api/wallet')).body.balance;

describe('Stripe Checkout card top-ups', () => {
  test('is reported as unavailable until Stripe is configured', async () => {
    const ayesha = await login('ayesha@localfix.test');
    const wallet = await ayesha.get('/api/wallet');
    assert.equal(wallet.body.cardCheckout, null);
    const res = await ayesha.post('/api/wallet/checkout').set(H).send({ amount: 1000 });
    assert.equal(res.status, 400);
  });

  test('creates a hosted checkout session in PKR minor units, bound to the user', async () => {
    const stripe = fakeStripe();
    setStripeClient(stripe);
    const ayesha = await login('ayesha@localfix.test');
    assert.equal((await ayesha.get('/api/wallet')).body.cardCheckout, 'stripe');

    assert.equal((await ayesha.post('/api/wallet/checkout').set(H).send({ amount: 100 })).status, 400, 'below the Stripe minimum');
    const res = await ayesha.post('/api/wallet/checkout').set(H).send({ amount: 1500 });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.match(res.body.url, /^https:\/\/checkout\.stripe\.com\//);
    const s = stripe.sessions.get(res.body.id);
    assert.equal(s.amount_total, 150000);
    assert.equal(s.currency, 'pkr');
    assert.equal(s.metadata.purpose, 'wallet_topup');
    assert.match(s.success_url, /\/wallet\?topup=success&session_id=\{CHECKOUT_SESSION_ID\}$/);

    // Card top-ups no longer go through the instant sandbox endpoint.
    assert.equal((await ayesha.post('/api/wallet/topup').set(H).send({ amount: 1000, method: 'card' })).status, 400);
    setStripeClient(null);
  });

  test('credits the wallet exactly once across webhook retries and the return confirmation', async () => {
    const stripe = fakeStripe();
    setStripeClient(stripe);
    const previousSecret = env.STRIPE_WEBHOOK_SECRET;
    env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    try {
      const ayesha = await login('ayesha@localfix.test');
      const start = await balance(ayesha);
      const { body } = await ayesha.post('/api/wallet/checkout').set(H).send({ amount: 2000 });

      // Not paid yet: confirming changes nothing.
      const pending = await ayesha.get(`/api/wallet/checkout/${body.id}`);
      assert.equal(pending.status, 200);
      assert.equal(pending.body.status, 'pending');
      assert.equal(await balance(ayesha), start);

      stripe.sessions.get(body.id).payment_status = 'paid';
      stripe.sessions.get(body.id).status = 'complete';
      const event = { id: 'evt_1', type: 'checkout.session.completed', data: { object: stripe.sessions.get(body.id) } };
      const send = (sig) =>
        request(app).post('/webhooks/stripe').set('Content-Type', 'application/json').set('Stripe-Signature', sig).send(JSON.stringify(event));

      assert.equal((await send('forged')).status, 400, 'unsigned webhooks are rejected');
      assert.equal(await balance(ayesha), start);

      assert.equal((await send('valid')).status, 200);
      assert.equal((await send('valid')).status, 200, 'Stripe retries are acknowledged');
      const confirm = await ayesha.get(`/api/wallet/checkout/${body.id}`);
      assert.equal(confirm.body.status, 'paid');
      assert.equal(confirm.body.credited, false, 'already credited by the webhook');

      assert.equal(await balance(ayesha), start + 2000);
      const txs = await Transaction.find({ reference: body.id.slice(0, 60) });
      assert.equal(txs.length, 1);
      assert.equal(txs[0].type, 'topup');
      assert.equal(await ProcessedEvent.countDocuments({ key: `checkout:${body.id}` }), 1);
    } finally {
      env.STRIPE_WEBHOOK_SECRET = previousSecret;
      setStripeClient(null);
    }
  });

  test('a return confirmation alone also credits once, and only for the session owner', async () => {
    const stripe = fakeStripe();
    setStripeClient(stripe);
    try {
      const ayesha = await login('ayesha@localfix.test');
      const tariq = await login('tariq@localfix.test');
      const start = await balance(ayesha);
      const { body } = await ayesha.post('/api/wallet/checkout').set(H).send({ amount: 500 });
      stripe.sessions.get(body.id).payment_status = 'paid';

      const stranger = await tariq.get(`/api/wallet/checkout/${body.id}`);
      assert.equal(stranger.body.status, 'not_found');

      const first = await ayesha.get(`/api/wallet/checkout/${body.id}`);
      const again = await ayesha.get(`/api/wallet/checkout/${body.id}`);
      assert.deepEqual([first.body.credited, again.body.credited], [true, false]);
      assert.equal(await balance(ayesha), start + 500);
      assert.equal((await ayesha.get('/api/wallet/checkout/not-a-session')).status, 400);
    } finally {
      setStripeClient(null);
    }
  });

  test('the webhook endpoint is hidden when Stripe is not configured', async () => {
    const res = await request(app).post('/webhooks/stripe').set('Content-Type', 'application/json').send('{}');
    assert.equal(res.status, 404);
  });
});

describe('PayFast hosted checkout top-ups', () => {
  const CFG = { merchantId: '102', securedKey: 'secret-key', merchantName: 'LocalFix', base: 'https://ipguat.apps.net.pk' };
  const tokenCalls = [];
  const fakeFetch = async (url, init) => {
    tokenCalls.push({ url, body: Object.fromEntries(new URLSearchParams(init.body)) });
    return { ok: true, status: 200, json: async () => ({ ACCESS_TOKEN: 'tok-123', MERCHANT_ID: '102' }) };
  };
  const enable = () => {
    setPayfastConfig(CFG);
    setPayfastFetch(fakeFetch);
  };
  const disable = () => {
    setPayfastConfig(null);
    setPayfastFetch(null);
  };
  const callback = (basketId, errCode, extra = {}) => ({
    basket_id: basketId,
    err_code: errCode,
    transaction_id: 'T-9',
    validation_hash: validationHash(basketId, errCode, CFG),
    ...extra,
  });

  test('is reported as unavailable until PayFast is configured', async () => {
    disable();
    const ayesha = await login('ayesha@localfix.test');
    assert.equal((await ayesha.get('/api/wallet')).body.payfast, false);
    assert.equal((await ayesha.post('/api/wallet/payfast').set(H).send({ amount: 500 })).status, 400);
    assert.equal((await request(app).post('/webhooks/payfast').send({})).status, 404);
  });

  test('starts a checkout with a token and the form PayFast expects', async () => {
    enable();
    try {
      const ayesha = await login('ayesha@localfix.test');
      assert.equal((await ayesha.get('/api/wallet')).body.payfast, true);
      assert.equal((await ayesha.post('/api/wallet/topup').set(H).send({ amount: 500, method: 'jazzcash' })).status, 400, 'sandbox top-ups are off');
      const res = await ayesha.post('/api/wallet/payfast').set(H).send({ amount: 1500, method: 'jazzcash' });
      assert.equal(res.status, 201);
      assert.equal(res.body.action, 'https://ipguat.apps.net.pk/Ecommerce/api/Transaction/PostTransaction');
      const call = tokenCalls.at(-1);
      assert.match(call.url, /GetAccessToken$/);
      assert.deepEqual(
        [call.body.MERCHANT_ID, call.body.SECURED_KEY, call.body.TXNAMT, call.body.BASKET_ID],
        ['102', 'secret-key', '1500.00', res.body.basketId]
      );
      const f = res.body.fields;
      assert.equal(f.TOKEN, 'tok-123');
      assert.equal(f.TXNAMT, '1500.00');
      assert.equal(f.BASKET_ID, res.body.basketId);
      assert.match(f.SUCCESS_URL, /\/payments\/payfast\/return\?outcome=success$/);
      assert.match(f.CHECKOUT_URL, /\/webhooks\/payfast$/);
      assert.equal(f.SECURED_KEY, undefined, 'the secured key never reaches the browser');
      const order = await PayfastOrder.findOne({ basketId: res.body.basketId });
      assert.equal(order.amount, 1500);
      assert.equal(order.status, 'pending');
    } finally {
      disable();
    }
  });

  test('credits exactly once across the IPN and the return, and rejects forged callbacks', async () => {
    enable();
    try {
      const ayesha = await login('ayesha@localfix.test');
      const start = await balance(ayesha);
      const { body } = await ayesha.post('/api/wallet/payfast').set(H).send({ amount: 2000, method: 'easypaisa' });
      const id = body.basketId;

      const forged = { basket_id: id, err_code: '000', validation_hash: 'deadbeef' };
      assert.equal((await request(app).post('/webhooks/payfast').type('form').send(forged)).status, 400);
      const wrongAmount = callback(id, '000', { transaction_amount: '99999' });
      assert.equal((await request(app).post('/webhooks/payfast').type('form').send(wrongAmount)).status, 400);
      assert.equal(await balance(ayesha), start);

      assert.equal((await request(app).post('/webhooks/payfast').type('form').send(callback(id, '000'))).status, 200);
      assert.equal((await request(app).post('/webhooks/payfast').type('form').send(callback(id, '000'))).status, 200, 'retries are acknowledged');
      const back = await request(app).get('/payments/payfast/return').query(callback(id, '000'));
      assert.equal(back.status, 303);
      assert.match(back.headers.location, new RegExp(`/wallet\\?payfast=success&basket=${id}$`));

      assert.equal(await balance(ayesha), start + 2000);
      assert.equal(await ProcessedEvent.countDocuments({ key: `payfast:${id}` }), 1);
      const status = await ayesha.get(`/api/wallet/payfast/${id}`);
      assert.deepEqual([status.body.status, status.body.amount], ['paid', 2000]);
      const tariq = await login('tariq@localfix.test');
      assert.equal((await tariq.get(`/api/wallet/payfast/${id}`)).status, 400, 'only the owner can read it');
    } finally {
      disable();
    }
  });

  test('a failed payment credits nothing and is shown as failed', async () => {
    enable();
    try {
      const ayesha = await login('ayesha@localfix.test');
      const start = await balance(ayesha);
      const { body } = await ayesha.post('/api/wallet/payfast').set(H).send({ amount: 700 });
      const back = await request(app)
        .get('/payments/payfast/return')
        .query(callback(body.basketId, '97', { err_msg: 'Insufficient balance' }));
      assert.match(back.headers.location, /payfast=failed/);
      assert.equal(await balance(ayesha), start);
      const status = await ayesha.get(`/api/wallet/payfast/${body.basketId}`);
      assert.deepEqual([status.body.status, status.body.message], ['failed', 'Insufficient balance']);
    } finally {
      disable();
    }
  });
});

describe('SMS phone verification', () => {
  test('normalises Pakistani mobile numbers to E.164', () => {
    assert.equal(toE164Pk('0300 1234567'), '+923001234567');
    assert.equal(toE164Pk('+92 300-1234567'), '+923001234567');
    assert.equal(toE164Pk('923001234567'), '+923001234567');
    assert.equal(toE164Pk('051 1234567'), null, 'landlines are not SMS-capable');
    assert.equal(toE164Pk('12345'), null);
  });

  test('development verifier: send, reject a wrong code, accept the right one', async () => {
    setSmsVerifier(null);
    const ayesha = await login('ayesha@localfix.test');
    assert.equal((await ayesha.post('/api/users/me/phone/verification').set(H).send({ phone: '051 1234567' })).status, 400);

    const sent = await ayesha.post('/api/users/me/phone/verification').set(H).send({ phone: '0300 7654321' });
    assert.equal(sent.status, 202, JSON.stringify(sent.body));
    assert.equal(sent.body.phone, '+923007654321');
    assert.equal(sent.body.provider, 'development');
    assert.match(sent.body.devCode, /^\d{6}$/);

    const wrong = String((Number(sent.body.devCode) + 1) % 1_000_000).padStart(6, '0');
    assert.equal((await ayesha.post('/api/users/me/phone/verification/check').set(H).send({ code: wrong })).status, 400);

    const ok = await ayesha.post('/api/users/me/phone/verification/check').set(H).send({ code: sent.body.devCode });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.phone, '+923007654321');
    assert.equal(ok.body.user.phoneVerified, true);

    // Changing the number drops the verified mark.
    const changed = await ayesha.patch('/api/users/me').set(H).send({ phone: '0300 1112223' });
    assert.equal(changed.body.user.phoneVerified, false);
  });

  test('a number verified on one account cannot be claimed by another', async () => {
    await User.updateOne({ email: 'tariq@localfix.test' }, { phone: '+923009998887', phoneVerifiedAt: new Date() });
    const ayesha = await login('ayesha@localfix.test');
    const res = await ayesha.post('/api/users/me/phone/verification').set(H).send({ phone: '03009998887' });
    assert.equal(res.status, 409);
  });

  test('with Twilio configured the code is never echoed back', async () => {
    const sent = [];
    setSmsVerifier({
      name: 'twilio',
      async start(phone) {
        sent.push(phone);
        return {};
      },
      async check(phone, code) {
        return code === '424242';
      },
    });
    try {
      const ayesha = await login('ayesha@localfix.test');
      const res = await ayesha.post('/api/users/me/phone/verification').set(H).send({ phone: '0321 5550000' });
      assert.equal(res.status, 202);
      assert.equal(res.body.provider, 'twilio');
      assert.equal(res.body.devCode, undefined);
      assert.deepEqual(sent, ['+923215550000']);
      const ok = await ayesha.post('/api/users/me/phone/verification/check').set(H).send({ code: '424242' });
      assert.equal(ok.body.user.phoneVerified, true);
    } finally {
      setSmsVerifier(null);
    }
  });

  test('verified providers expose the phone-verified trust signal publicly', async () => {
    const tariq = await User.findOne({ email: 'tariq@localfix.test' });
    const res = await request(app).get(`/api/providers/${tariq._id}`);
    assert.equal(res.status, 200);
    const provider = res.body.provider || res.body;
    assert.equal(provider.phoneVerified, true);
    assert.equal(provider.phone, undefined, 'the number itself stays private');
  });
});
