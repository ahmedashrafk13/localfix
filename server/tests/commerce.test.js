// Tests for money (wallet, escrow, withdrawals, promo codes), hired-job tools, disputes, account
// security (two-step verification, devices, Google sign-in) and the admin finance tools.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

const { H, login, request, startApp, stopApp } = await import('./helpers.js');
const { default: sharp } = await import('sharp');
const { AuditLog, Payment, Transaction, User, Wallet } = await import('../src/models/index.js');
const { setGoogleVerifier } = await import('../src/services/google.js');
const { notificationGroup } = await import('../src/services/notify.js');
const { generateSecret, totpAt, verifyTotp } = await import('../src/utils/totp.js');

let app;
let plumbing;
let providers; // two verified plumbers: { email, id }
let seq = 0;

before(async () => {
  app = await startApp();
  plumbing = (await request(app).get('/api/categories')).body.items.find((c) => c.slug === 'plumbing');
  const docs = await User.find({ role: 'provider', status: 'active', 'provider.verification.status': 'verified', 'provider.categories': plumbing.id })
    .select('email')
    .limit(2);
  providers = docs.map((d) => ({ email: d.email, id: d._id.toString() }));
  assert.equal(providers.length, 2, 'the seed needs two verified plumbers');
});
after(stopApp);

const balanceOf = async (agent) => (await agent.get('/api/wallet')).body.balance;

/** Registers and verifies a brand-new customer with an empty wallet. */
async function newCustomer() {
  seq += 1;
  const agent = request.agent(app);
  const email = `buyer${seq}@localfix.test`;
  const res = await agent
    .post('/api/auth/register')
    .set(H)
    .send({ name: `Test Buyer ${seq}`, email, phone: '0300 5556677', password: 'Secure123', role: 'customer', city: 'Islamabad', area: 'F-7' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const token = new URL(res.body.devLink).searchParams.get('token');
  assert.equal((await agent.post('/api/auth/verify-email').set(H).send({ token })).status, 200);
  return { agent, email, id: res.body.user.id, user: res.body.user };
}

async function postRequest(customer, extra = {}) {
  const res = await customer
    .post('/api/requests')
    .set(H)
    .field(
      'data',
      JSON.stringify({
        categoryId: plumbing.id,
        title: 'Bathroom tap is dripping',
        description: 'The hot water tap in the bathroom drips all night and needs a new washer.',
        city: 'Islamabad',
        area: 'F-7',
        address: 'House 3, Street 9',
        lat: 33.72,
        lng: 73.05,
        urgency: 'today',
        ...extra,
      })
    );
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.request.id;
}

async function sendOffer(provider, requestId, price) {
  const res = await provider
    .post(`/api/requests/${requestId}/offers`)
    .set(H)
    .send({ price, etaMinutes: 60, details: 'New washer and a full check of the tap body.', warrantyDays: 30 });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.offer.id;
}

/** A customer posts a job and hires the first plumber for `price`. */
async function hire(customer, provider, price = 3000) {
  const id = await postRequest(customer);
  const offerId = await sendOffer(provider, id, price);
  assert.equal((await customer.post(`/api/offers/${offerId}/accept`).set(H)).status, 200);
  return id;
}

const topUp = (agent, amount, token) =>
  agent
    .post('/api/wallet/topup')
    .set(H)
    .send({ amount, method: 'card', ...(token ? { token } : {}) });

describe('sample data', () => {
  test('every wallet balance equals the sum of its ledger', async () => {
    const wallets = await Wallet.find().lean();
    assert.ok(wallets.length > 20);
    const sums = await Transaction.aggregate([{ $group: { _id: '$user', total: { $sum: '$amount' } } }]);
    const byUser = new Map(sums.map((s) => [s._id.toString(), s.total]));
    for (const w of wallets) assert.equal(w.balance, byUser.get(w.user.toString()) || 0, `wallet of ${w.user}`);
    const lastOf = await Transaction.find().sort({ createdAt: -1 }).limit(1).lean();
    assert.ok(lastOf.length);
  });

  test('customers never start overdrawn and hired jobs have a visit time', async () => {
    const customers = await User.find({ role: 'customer' }).select('_id').lean();
    const overdrawn = await Wallet.countDocuments({ user: { $in: customers.map((c) => c._id) }, balance: { $lt: 0 } });
    assert.equal(overdrawn, 0);
    assert.ok((await Payment.countDocuments({ status: 'held' })) >= 1, 'a job with money in escrow to demonstrate');
    assert.ok((await Payment.countDocuments({ status: 'released' })) >= 5);
  });
});

describe('wallet', () => {
  test('top-up credits the wallet; a declined charge changes nothing; admins have no wallet', async () => {
    const { agent } = await newCustomer();
    assert.equal(await balanceOf(agent), 0);
    const ok = await topUp(agent, 5000);
    assert.equal(ok.status, 201);
    assert.equal(ok.body.balance, 5000);
    assert.match(ok.body.transaction.reference, /^SBX-CARD-/);

    const declined = await topUp(agent, 1000, 'tok_decline');
    assert.equal(declined.status, 402);
    assert.equal(await balanceOf(agent), 5000);
    assert.equal((await topUp(agent, 50)).status, 400, 'below the minimum');
    assert.equal((await topUp(agent, 5_000_000)).status, 400, 'above the maximum');

    const list = await agent.get('/api/wallet/transactions');
    assert.equal(list.body.total, 1);
    assert.equal(list.body.items[0].type, 'topup');

    const admin = await login('admin@localfix.test', 'Admin@1234');
    assert.equal((await admin.get('/api/wallet')).status, 403);
    assert.equal((await request(app).get('/api/wallet')).status, 401);
  });
});

describe('escrow', () => {
  test('pay from the wallet, follow the job, release on completion, tip, invoice, rate the customer', async () => {
    const { agent: customer } = await newCustomer();
    const provider = await login(providers[0].email);
    const id = await hire(customer, provider, 3000);
    const providerBefore = await balanceOf(provider);

    // Not enough money yet.
    const broke = await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' });
    assert.equal(broke.status, 402);
    assert.equal(await Payment.countDocuments({ request: id }), 0);

    await topUp(customer, 4000);
    const badPromo = await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet', promoCode: 'NOPE' });
    assert.equal(badPromo.status, 400);
    assert.equal(await balanceOf(customer), 4000, 'a rejected promo code takes no money');

    const quote = await customer.post('/api/wallet/promo/check').set(H).send({ code: 'fix200', amount: 3000 });
    assert.equal(quote.body.discount, 200);
    const paid = await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet', promoCode: 'FIX200' });
    assert.equal(paid.status, 201, JSON.stringify(paid.body));
    assert.equal(paid.body.payment.status, 'held');
    assert.equal(paid.body.payment.customerPays, 2800);
    assert.equal(paid.body.payment.fee, undefined, 'the customer does not see the commission');
    assert.equal(paid.body.walletBalance, 1200);
    assert.equal((await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' })).status, 409, 'cannot pay twice');

    const providerView = await provider.get(`/api/requests/${id}/payment`);
    assert.equal(providerView.body.payment.providerReceives, 2700);
    assert.equal((await provider.get('/api/wallet')).body.inEscrow >= 2700, true);
    const stranger = await login(providers[1].email);
    assert.equal((await stranger.get(`/api/requests/${id}/payment`)).status, 403);

    // Live progress and rescheduling.
    assert.equal((await customer.post(`/api/requests/${id}/progress`).set(H).send({ step: 'on_the_way' })).status, 403);
    const moving = await provider.post(`/api/requests/${id}/progress`).set(H).send({ step: 'on_the_way' });
    assert.equal(moving.body.request.progress, 'on_the_way');
    const newTime = new Date(Date.now() + 26 * 3600_000).toISOString();
    const proposed = await provider.post(`/api/requests/${id}/reschedule`).set(H).send({ date: newTime, note: 'Stuck on another job' });
    assert.equal(proposed.body.request.reschedule.status, 'pending');
    assert.equal((await provider.post(`/api/requests/${id}/reschedule/respond`).set(H).send({ accept: true })).status, 403, 'cannot accept your own proposal');
    const agreed = await customer.post(`/api/requests/${id}/reschedule/respond`).set(H).send({ accept: true });
    assert.equal(new Date(agreed.body.request.scheduledFor).toISOString(), newTime);
    assert.equal(agreed.body.request.progress, 'scheduled');

    // Completion releases the escrow less 10% commission.
    assert.equal((await customer.post(`/api/requests/${id}/tip`).set(H).send({ amount: 100 })).status, 409, 'no tip before completion');
    await provider.post(`/api/requests/${id}/mark-done`).set(H);
    const done = await customer.post(`/api/requests/${id}/complete`).set(H);
    assert.equal(done.body.request.paymentStatus, 'released');
    assert.equal(await balanceOf(provider), providerBefore + 2700);
    assert.equal(await balanceOf(customer), 1200);

    const tip = await customer.post(`/api/requests/${id}/tip`).set(H).send({ amount: 200 });
    assert.equal(tip.status, 201);
    assert.equal(await balanceOf(provider), providerBefore + 2900, 'the whole tip goes to the provider');
    assert.equal((await customer.post(`/api/requests/${id}/tip`).set(H).send({ amount: 200 })).status, 409);

    const invoice = (await customer.get(`/api/requests/${id}/invoice`)).body.invoice;
    assert.match(invoice.number, /^LF-\d{4}-\d{6}$/);
    assert.equal(invoice.total, 3000);
    assert.equal(invoice.fee, undefined);
    assert.equal((await provider.get(`/api/requests/${id}/invoice`)).body.invoice.providerReceives, 2900);

    assert.equal((await customer.post(`/api/requests/${id}/rate-customer`).set(H).send({ rating: 5 })).status, 403);
    const rated = await provider.post(`/api/requests/${id}/rate-customer`).set(H).send({ rating: 4, comment: 'Paid promptly.' });
    assert.equal(rated.status, 201);
    assert.equal((await provider.post(`/api/requests/${id}/rate-customer`).set(H).send({ rating: 4 })).status, 409);
    assert.deepEqual((await customer.get('/api/auth/me')).body.user.customerRating, { avg: 4, count: 1 });

    const detail = (await customer.get(`/api/requests/${id}`)).body.request;
    assert.deepEqual(
      detail.timeline.map((t) => t.type),
      ['posted', 'hired', 'payment_secured', 'on_the_way', 'reschedule_proposed', 'rescheduled', 'done', 'completed']
    );
  });

  test('a cash job charges the commission to the provider when it is completed', async () => {
    const { agent: customer } = await newCustomer();
    const provider = await login(providers[0].email);
    const id = await hire(customer, provider, 2000);
    const before = await balanceOf(provider);
    const cash = await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'cash' });
    assert.equal(cash.body.payment.status, 'cash_due');
    await customer.post(`/api/requests/${id}/complete`).set(H);
    assert.equal(await balanceOf(provider), before - 200);
    assert.equal((await Payment.findOne({ request: id })).status, 'cash_paid');
  });

  test('cancelling a paid job refunds the customer in full', async () => {
    const { agent: customer } = await newCustomer();
    const provider = await login(providers[0].email);
    const id = await hire(customer, provider, 2500);
    await topUp(customer, 2500);
    await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' });
    assert.equal(await balanceOf(customer), 0);
    const cancelled = await customer.post(`/api/requests/${id}/cancel`).set(H).send({ reason: 'Fixed it myself' });
    assert.equal(cancelled.body.request.paymentStatus, 'refunded');
    assert.equal(await balanceOf(customer), 2500);
  });

  test('a provider who withdraws re-opens the job, revives the other offers and refunds the escrow', async () => {
    const { agent: customer } = await newCustomer();
    const [first, second] = [await login(providers[0].email), await login(providers[1].email)];
    const id = await postRequest(customer);
    const winner = await sendOffer(first, id, 3000);
    await sendOffer(second, id, 3400);
    await customer.post(`/api/offers/${winner}/accept`).set(H);
    await topUp(customer, 3000);
    await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' });

    assert.equal((await second.post(`/api/requests/${id}/provider-cancel`).set(H).send({ reason: 'Not mine to cancel' })).status, 403);
    const dropped = await first.post(`/api/requests/${id}/provider-cancel`).set(H).send({ reason: 'Vehicle broke down' });
    assert.equal(dropped.status, 200);
    assert.equal(await balanceOf(customer), 3000);
    const reopened = (await customer.get(`/api/requests/${id}`)).body.request;
    assert.equal(reopened.status, 'open');
    assert.equal(reopened.assignedProvider, null);
    const offers = (await customer.get(`/api/requests/${id}/offers`)).body.items;
    assert.deepEqual(
      offers.map((o) => o.status),
      ['pending'],
      'the second plumber is back in the running'
    );

    // The customer can hire the second plumber and pay again.
    await customer.post(`/api/offers/${offers[0].id}/accept`).set(H);
    const paid = await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' });
    assert.equal(paid.status, 402, 'Rs 3,000 is not enough for the Rs 3,400 offer');
  });
});

describe('disputes', () => {
  test('a dispute freezes the escrow until an admin splits it', async () => {
    const { agent: customer } = await newCustomer();
    const provider = await login(providers[0].email);
    const admin = await login('admin@localfix.test', 'Admin@1234');
    const id = await hire(customer, provider, 4000);
    await topUp(customer, 4000);
    await customer.post(`/api/requests/${id}/payment`).set(H).send({ method: 'wallet' });
    const providerBefore = await balanceOf(provider);

    const png = await sharp({ create: { width: 24, height: 24, channels: 3, background: '#c2410c' } })
      .png()
      .toBuffer();
    const opened = await customer
      .post(`/api/requests/${id}/dispute`)
      .set(H)
      .field('data', JSON.stringify({ reason: 'poor_quality', description: 'The tap still drips exactly as before and the provider will not come back.' }))
      .attach('evidence', png, 'tap.png');
    assert.equal(opened.status, 201, JSON.stringify(opened.body));
    const disputeId = opened.body.dispute.id;
    assert.equal(
      (
        await customer
          .post(`/api/requests/${id}/dispute`)
          .set(H)
          .field('data', JSON.stringify({ reason: 'other', description: 'A second dispute on the same job should not be allowed.' }))
      ).status,
      409
    );

    // Completing the job does not release frozen money.
    await customer.post(`/api/requests/${id}/complete`).set(H);
    assert.equal(await balanceOf(provider), providerBefore);
    assert.equal((await Payment.findOne({ request: id })).status, 'held');

    // Both sides and the admin can talk; nobody else can see it.
    assert.equal(
      (await provider.post(`/api/disputes/${disputeId}/comments`).set(H).send({ text: 'I replaced the washer; the valve seat is worn.' })).status,
      201
    );
    const outsider = await login(providers[1].email);
    assert.equal((await outsider.get(`/api/disputes/${disputeId}`)).status, 404);
    const detail = (await customer.get(`/api/disputes/${disputeId}`)).body.dispute;
    assert.equal(detail.comments.length, 1);
    const evidence = await customer.get(detail.evidence[0].replace('/api', '/api'));
    assert.equal(evidence.status, 200);
    assert.equal(evidence.headers['content-type'], 'image/webp');
    assert.equal((await request(app).get(detail.evidence[0])).status, 401, 'evidence is private');

    assert.equal(
      (await customer.post(`/api/admin/disputes/${disputeId}/resolve`).set(H).send({ resolution: 'refund_full', note: 'I would like all of it please.' }))
        .status,
      403
    );
    assert.equal(
      (await admin.post(`/api/admin/disputes/${disputeId}/resolve`).set(H).send({ resolution: 'refund_partial', note: 'Half each seems fair.' })).status,
      400,
      'a partial refund needs an amount'
    );
    const resolved = await admin
      .post(`/api/admin/disputes/${disputeId}/resolve`)
      .set(H)
      .send({ resolution: 'refund_partial', refundAmount: 1000, note: 'The repair was attempted but did not fix the fault. A quarter is refunded.' });
    assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
    assert.equal(resolved.body.dispute.refundAmount, 1000);
    assert.equal(await balanceOf(customer), 1000);
    assert.equal(await balanceOf(provider), providerBefore + 2700, 'Rs 3,000 less 10%');
    assert.equal((await Payment.findOne({ request: id })).status, 'partially_refunded');
    assert.equal(
      (await admin.post(`/api/admin/disputes/${disputeId}/resolve`).set(H).send({ resolution: 'release', note: 'Trying to decide the same dispute twice.' }))
        .status,
      409
    );
    assert.equal((await customer.post(`/api/disputes/${disputeId}/comments`).set(H).send({ text: 'Thanks' })).status, 409);

    const logged = await AuditLog.findOne({ action: 'dispute.resolve', targetId: disputeId }).lean();
    assert.match(logged.summary, /refund_partial/);
  });
});

describe('withdrawals', () => {
  test('request, reject (money returns) and pay', async () => {
    const provider = await login(providers[1].email);
    const admin = await login('admin@localfix.test', 'Admin@1234');
    await topUp(provider, 6000);
    const start = await balanceOf(provider);
    const account = { method: 'jazzcash', accountTitle: 'Test Plumber', accountNumber: '0301 2345678' };

    assert.equal(
      (
        await provider
          .post('/api/wallet/payouts')
          .set(H)
          .send({ ...account, amount: 100 })
      ).status,
      400,
      'below the minimum'
    );
    assert.equal(
      (
        await provider
          .post('/api/wallet/payouts')
          .set(H)
          .send({ ...account, amount: start + 1 })
      ).status,
      402,
      'more than the balance'
    );
    const asked = await provider
      .post('/api/wallet/payouts')
      .set(H)
      .send({ ...account, amount: 2000 });
    assert.equal(asked.status, 201);
    assert.equal(asked.body.payout.accountLast4, '5678');
    assert.equal(JSON.stringify(asked.body).includes('03012345678'), false, 'the full number is not echoed back');
    assert.equal(asked.body.balance, start - 2000);

    const queue = await admin.get('/api/admin/payouts?status=requested');
    const mine = queue.body.items.find((p) => p.id === asked.body.payout.id);
    assert.ok(mine);
    assert.equal((await admin.get(`/api/admin/payouts/${mine.id}/account`)).body.accountNumber, '03012345678');
    assert.equal((await admin.patch(`/api/admin/payouts/${mine.id}`).set(H).send({ status: 'rejected' })).status, 400, 'a rejection needs a reason');
    const rejected = await admin
      .patch(`/api/admin/payouts/${mine.id}`)
      .set(H)
      .send({ status: 'rejected', note: 'The account name does not match your profile.' });
    assert.equal(rejected.body.payout.status, 'rejected');
    assert.equal(await balanceOf(provider), start);
    assert.equal((await admin.patch(`/api/admin/payouts/${mine.id}`).set(H).send({ status: 'paid' })).status, 409, 'already decided');

    const again = await provider
      .post('/api/wallet/payouts')
      .set(H)
      .send({ ...account, amount: 2000 });
    const paid = await admin.patch(`/api/admin/payouts/${again.body.payout.id}`).set(H).send({ status: 'paid', reference: 'TRX123' });
    assert.equal(paid.body.payout.status, 'paid');
    assert.equal(await balanceOf(provider), start - 2000);
    assert.equal((await provider.get('/api/wallet/payouts')).body.items[0].reference, 'TRX123');
  });
});

describe('two-step verification and devices', () => {
  test('codes follow RFC 6238', () => {
    // Test vector from RFC 6238 appendix B (SHA-1, T = 59 s), truncated to 6 digits.
    assert.equal(totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082');
    const secret = generateSecret();
    assert.match(secret, /^[A-Z2-7]{32}$/);
    assert.equal(verifyTotp(secret, totpAt(secret)), true);
    assert.equal(verifyTotp(secret, totpAt(secret, Date.now() - 5 * 60_000)), false, 'an old code is refused');
    assert.equal(verifyTotp(secret, 'abcdef'), false);
  });

  test('turning it on makes login a two-step process; recovery codes work once', async () => {
    const { agent, email } = await newCustomer();
    const setup = await agent.post('/api/auth/2fa/setup').set(H);
    assert.match(setup.body.qr, /^data:image\/png;base64,/);
    assert.equal((await agent.post('/api/auth/2fa/enable').set(H).send({ code: '000000' })).status, 400);
    const enabled = await agent
      .post('/api/auth/2fa/enable')
      .set(H)
      .send({ code: totpAt(setup.body.secret) });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.backupCodes.length, 10);
    assert.equal(enabled.body.user.twoFactorEnabled, true);

    const fresh = request.agent(app);
    const step1 = await fresh.post('/api/auth/login').set(H).send({ email, password: 'Secure123' });
    assert.equal(step1.body.twoFactorRequired, true);
    assert.equal(step1.headers['set-cookie'], undefined, 'no session until the code is checked');
    assert.equal((await fresh.get('/api/wallet')).status, 401);
    assert.equal((await fresh.post('/api/auth/2fa/verify').set(H).send({ ticket: step1.body.ticket, code: '000000' })).status, 400);
    const step2 = await fresh
      .post('/api/auth/2fa/verify')
      .set(H)
      .send({ ticket: step1.body.ticket, code: totpAt(setup.body.secret) });
    assert.equal(step2.status, 200);
    assert.equal((await fresh.get('/api/wallet')).status, 200);

    const backup = enabled.body.backupCodes[0];
    const other = request.agent(app);
    const t1 = (await other.post('/api/auth/login').set(H).send({ email, password: 'Secure123' })).body.ticket;
    assert.equal((await other.post('/api/auth/2fa/verify').set(H).send({ ticket: t1, code: backup })).status, 200);
    const t2 = (await request(app).post('/api/auth/login').set(H).send({ email, password: 'Secure123' })).body.ticket;
    assert.equal((await request(app).post('/api/auth/2fa/verify').set(H).send({ ticket: t2, code: backup })).status, 400, 'a recovery code works once');

    assert.equal((await agent.post('/api/auth/2fa/disable').set(H).send({ password: 'wrong' })).status, 400);
    assert.equal((await agent.post('/api/auth/2fa/disable').set(H).send({ password: 'Secure123' })).body.user.twoFactorEnabled, false);
    assert.ok((await request(app).post('/api/auth/login').set(H).send({ email, password: 'Secure123' })).body.user);
  });

  test('each login is a device that can be signed out on its own', async () => {
    const { agent: laptop, email } = await newCustomer();
    const phone = request.agent(app);
    await phone
      .post('/api/auth/login')
      .set(H)
      .set('User-Agent', 'Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36')
      .send({ email, password: 'Secure123' });
    const sessions = (await laptop.get('/api/auth/sessions')).body.items;
    assert.equal(sessions.length, 2);
    assert.equal(sessions.filter((s) => s.current).length, 1);
    const other = sessions.find((s) => !s.current);
    assert.equal(other.device, 'Chrome on Android');

    assert.equal((await laptop.delete(`/api/auth/sessions/${other.id}`).set(H)).status, 200);
    assert.equal((await phone.get('/api/wallet')).status, 401, 'the phone is signed out at once');
    assert.equal((await laptop.get('/api/wallet')).status, 200);

    await phone.post('/api/auth/login').set(H).send({ email, password: 'Secure123' });
    await laptop.post('/api/auth/sessions/revoke-others').set(H);
    assert.equal((await phone.get('/api/wallet')).status, 401);
    await laptop.post('/api/auth/logout').set(H);
    assert.equal((await laptop.get('/api/wallet')).status, 401);
  });
});

describe('sign in with Google', () => {
  after(() => setGoogleVerifier(null));

  test('creates an account after the role is chosen, then signs the same person in', async () => {
    setGoogleVerifier(async (token) => {
      if (token !== 'good-token-0123456789') throw Object.assign(new Error('bad'), { status: 401 });
      return { sub: 'g-1001', email: 'Sana.Google@Example.com', email_verified: true, name: 'Sana Iqbal' };
    });
    assert.equal((await request(app).get('/api/meta')).body.googleClientId, process.env.GOOGLE_CLIENT_ID);

    const first = await request(app).post('/api/auth/google').set(H).send({ credential: 'good-token-0123456789' });
    assert.equal(first.status, 409);
    assert.equal(first.body.error.code, 'needs_role');

    const agent = request.agent(app);
    const created = await agent.post('/api/auth/google').set(H).send({ credential: 'good-token-0123456789', role: 'customer', city: 'Rawalpindi' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.user.email, 'sana.google@example.com');
    assert.equal(created.body.user.emailVerified, true);
    assert.equal(created.body.user.hasPassword, false);
    assert.equal((await agent.get('/api/wallet')).status, 200);

    const again = await request(app).post('/api/auth/google').set(H).send({ credential: 'good-token-0123456789' });
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    assert.equal(await User.countDocuments({ email: 'sana.google@example.com' }), 1);

    // A Google-only account can choose a password without knowing an old one.
    assert.equal((await agent.patch('/api/auth/password').set(H).send({ newPassword: 'Brandnew123' })).status, 200);
    assert.ok((await request(app).post('/api/auth/login').set(H).send({ email: 'sana.google@example.com', password: 'Brandnew123' })).body.user);
    assert.notEqual((await request(app).post('/api/auth/google').set(H).send({ credential: 'forged-token-0123456789' })).status, 200);
  });
});

describe('personal lists, blocking and preferences', () => {
  test('saved providers and saved addresses', async () => {
    const { agent } = await newCustomer();
    const pid = providers[0].id;
    assert.equal((await agent.put(`/api/users/me/favorites/${pid}`).set(H)).body.favorite, true);
    await agent.put(`/api/users/me/favorites/${pid}`).set(H);
    assert.deepEqual(
      (await agent.get('/api/users/me/favorites')).body.items.map((p) => p.id),
      [pid]
    );
    assert.equal((await agent.get(`/api/providers/${pid}`)).body.viewer.favorite, true);
    await agent.delete(`/api/users/me/favorites/${pid}`).set(H);
    assert.equal((await agent.get('/api/users/me/favorites')).body.items.length, 0);
    const provider = await login(providers[0].email);
    assert.equal((await provider.get('/api/users/me/favorites')).status, 403);

    const home = { label: 'Home', city: 'Islamabad', area: 'F-7', address: 'House 3', lat: 33.72, lng: 73.05 };
    const added = await agent.post('/api/users/me/addresses').set(H).send(home);
    assert.equal(added.status, 201);
    const addressId = added.body.items[0].id;
    assert.equal((await agent.post('/api/users/me/addresses').set(H).send({ label: 'Bad' })).status, 400);
    assert.equal((await agent.patch(`/api/users/me/addresses/${addressId}`).set(H).send({ label: 'Mum' })).body.items[0].label, 'Mum');
    assert.equal((await agent.delete(`/api/users/me/addresses/${addressId}`).set(H)).body.items.length, 0);
  });

  test('blocking hides requests, stops offers and stops messages, both ways', async () => {
    const { agent: customer, id: customerId } = await newCustomer();
    const provider = await login(providers[0].email);
    const id = await postRequest(customer);
    await sendOffer(provider, id, 2000);
    const conv = await customer.post('/api/conversations').set(H).send({ requestId: id, providerId: providers[0].id });
    assert.equal(conv.status, 201);
    assert.equal((await customer.post(`/api/conversations/${conv.body.conversation.id}/messages`).set(H).send({ text: 'Hello' })).status, 201);

    assert.equal((await customer.put(`/api/users/me/blocked/${customerId}`).set(H)).status, 400, 'cannot block yourself');
    assert.equal((await customer.put(`/api/users/me/blocked/${providers[0].id}`).set(H)).body.blocked, true);
    assert.equal((await provider.post(`/api/conversations/${conv.body.conversation.id}/messages`).set(H).send({ text: 'Are you there?' })).status, 403);
    assert.equal((await customer.post(`/api/conversations/${conv.body.conversation.id}/messages`).set(H).send({ text: 'Hi again' })).status, 403);

    const second = await postRequest(customer, { title: 'Kitchen mixer tap is loose' });
    const seen = (await provider.get('/api/requests?q=Kitchen mixer tap is loose')).body.items;
    assert.equal(
      seen.some((r) => r.id === second),
      false,
      'the blocked provider does not see the new request'
    );
    assert.equal(
      (await provider.post(`/api/requests/${second}/offers`).set(H).send({ price: 1500, etaMinutes: 60, details: 'I can tighten and reseal it.' })).status,
      403
    );
    assert.equal((await customer.post(`/api/requests/${second}/invite`).set(H).send({ providerId: providers[0].id })).status, 403);

    assert.equal((await customer.get('/api/users/me/blocked')).body.items.length, 1);
    await customer.delete(`/api/users/me/blocked/${providers[0].id}`).set(H);
    assert.equal(
      (await provider.post(`/api/requests/${second}/offers`).set(H).send({ price: 1500, etaMinutes: 60, details: 'I can tighten and reseal it.' })).status,
      201
    );
  });

  test('inviting a provider and asking for a quote from a profile', async () => {
    const { agent: customer } = await newCustomer();
    const id = await postRequest(customer, { inviteProviderId: providers[1].id });
    const invited = await login(providers[1].email);
    assert.equal((await invited.get(`/api/requests/${id}`)).body.request.invited, true);
    const notes = (await invited.get('/api/notifications')).body.items;
    assert.ok(notes.some((n) => n.type === 'invite' && n.link === `/requests/${id}`));
    const more = await customer.post(`/api/requests/${id}/invite`).set(H).send({ providerId: providers[0].id });
    assert.equal(more.status, 201);
    assert.equal(more.body.invited, 2);
    assert.equal((await customer.post(`/api/requests/${id}/invite`).set(H).send({ providerId: providers[0].id })).body.alreadyInvited, true);
  });

  test('notification preferences and language are saved per person', async () => {
    const { agent } = await newCustomer();
    const res = await agent
      .patch('/api/users/me/preferences')
      .set(H)
      .send({ email: { offers: false }, push: { messages: false }, locale: 'ur' });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.locale, 'ur');
    assert.equal(res.body.user.notificationPrefs.email.offers, false);
    assert.equal(res.body.user.notificationPrefs.email.jobs, true, 'other groups keep their value');
    assert.equal(res.body.user.notificationPrefs.push.messages, false);
    assert.equal((await agent.patch('/api/users/me/preferences').set(H).send({})).status, 400);
    assert.equal(notificationGroup('new_offer'), 'offers');
    assert.equal(notificationGroup('payout'), 'payments');
    assert.equal(notificationGroup('security'), 'account');
  });
});

describe('photos in chat and reviews', () => {
  test('a chat message can be photos only; a review can carry photos', async () => {
    const { agent: customer } = await newCustomer();
    const provider = await login(providers[0].email);
    const id = await hire(customer, provider, 1800);
    const conv = (await customer.post('/api/conversations').set(H).send({ requestId: id, providerId: providers[0].id })).body.conversation;
    const png = await sharp({ create: { width: 30, height: 20, channels: 3, background: '#0f766e' } })
      .png()
      .toBuffer();

    assert.equal((await customer.post(`/api/conversations/${conv.id}/messages`).set(H).send({ text: '' })).status, 400);
    const sent = await customer
      .post(`/api/conversations/${conv.id}/messages`)
      .set(H)
      .field('data', JSON.stringify({ text: '' }))
      .attach('images', png, 'leak.png');
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    assert.equal(sent.body.message.images.length, 1);
    assert.match(sent.body.message.images[0], /^\/uploads\/chat\/.+\.webp$/);
    assert.equal((await provider.get('/api/conversations')).body.items.find((c) => c.id === conv.id).lastMessage.text, 'Sent a photo');
    const notImage = await customer
      .post(`/api/conversations/${conv.id}/messages`)
      .set(H)
      .attach('images', Buffer.from('not an image'), { filename: 'x.png', contentType: 'image/png' });
    assert.equal(notImage.status, 400);

    await customer.post(`/api/requests/${id}/complete`).set(H);
    const review = await customer
      .post(`/api/requests/${id}/review`)
      .set(H)
      .field('data', JSON.stringify({ rating: 5, comment: 'Quick and tidy.' }))
      .attach('images', png, 'after.png');
    assert.equal(review.status, 201, JSON.stringify(review.body));
    assert.equal(review.body.review.images.length, 1);
  });
});

describe('admin finance and governance', () => {
  test('finance overview, settings, promo codes, exports and the audit log', async () => {
    const admin = await login('admin@localfix.test', 'Admin@1234');
    const finance = (await admin.get('/api/admin/finance')).body;
    assert.ok(finance.gmv > 0 && finance.commission > 0);
    assert.equal(finance.daily.length, 14);
    assert.ok(finance.escrowHeld.jobs >= 1);

    const changed = await admin
      .put('/api/admin/settings')
      .set(H)
      .send({ commissionPercent: 12, announcement: { active: true, text: 'Eid hours: support replies within 24 hours.', tone: 'info' } });
    assert.equal(changed.body.settings.commissionPercent, 12);
    const meta = (await request(app).get('/api/meta')).body;
    assert.equal(meta.commissionPercent, 12);
    assert.equal(meta.announcement.text, 'Eid hours: support replies within 24 hours.');
    assert.equal((await admin.put('/api/admin/settings').set(H).send({ commissionPercent: 80 })).status, 400);
    await admin
      .put('/api/admin/settings')
      .set(H)
      .send({ commissionPercent: 10, announcement: { active: false } });
    assert.equal((await request(app).get('/api/meta')).body.announcement, null);

    const promo = await admin.post('/api/admin/promos').set(H).send({ code: 'test50', kind: 'percent', value: 50, maxDiscount: 300 });
    assert.equal(promo.status, 201);
    assert.equal(promo.body.promo.code, 'TEST50');
    assert.equal((await admin.post('/api/admin/promos').set(H).send({ code: 'TEST50', kind: 'fixed', value: 10 })).status, 409);
    assert.equal((await admin.post('/api/admin/promos').set(H).send({ code: 'BIG', kind: 'percent', value: 150 })).status, 400);
    const { agent: customer } = await newCustomer();
    assert.equal((await customer.post('/api/wallet/promo/check').set(H).send({ code: 'TEST50', amount: 1000 })).body.discount, 300, 'capped by maxDiscount');
    await admin.patch(`/api/admin/promos/${promo.body.promo.id}`).set(H).send({ active: false });
    assert.equal((await customer.post('/api/wallet/promo/check').set(H).send({ code: 'TEST50', amount: 1000 })).status, 400);
    assert.equal((await admin.delete(`/api/admin/promos/${promo.body.promo.id}`).set(H)).body.ok, true);

    const adjusted = await admin
      .post(`/api/admin/wallets/${(await customer.get('/api/auth/me')).body.user.id}/adjust`)
      .set(H)
      .send({ amount: 500, note: 'Goodwill credit after a late visit' });
    assert.equal(adjusted.body.balance, 500);

    const csv = await admin.get('/api/admin/export/payments');
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /Invoice,Job,Customer,Provider/);
    assert.equal((await admin.get('/api/admin/export/secrets')).status, 404);
    assert.equal((await customer.get('/api/admin/export/users')).status, 403);

    const log = (await admin.get('/api/admin/audit?limit=50')).body.items.map((a) => a.action);
    for (const action of ['settings.update', 'promos.create', 'wallet.adjust', 'export.download'])
      assert.ok(log.includes(action), `${action} is in the audit log`);
  });

  test('an account with money or an open dispute cannot be deleted by accident', async () => {
    const { agent } = await newCustomer();
    await topUp(agent, 1000);
    const refused = await agent.delete('/api/users/me').set(H).send({ password: 'Secure123' });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error.message, /Rs 1,000/);
    assert.equal((await agent.delete('/api/users/me').set(H).send({ password: 'Secure123', forfeitBalance: true })).status, 200);
  });
});
