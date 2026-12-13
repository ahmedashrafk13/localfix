// OpenAPI paths and schemas for money (wallet, escrow, withdrawals, promo codes), hired-job
// tools (progress, rescheduling, invoices, disputes), account security (two-step verification,
// devices, Google sign-in), personal lists and the admin finance and governance tools.
// openapi.js merges this with openapi.base.js and openapi.platform.js.

const session = [{ cookieAuth: [] }, { bearerAuth: [] }];
const json = (schema) => ({ 'application/json': { schema } });
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const err = (name) => ({ $ref: `#/components/responses/${name}` });
const obj = (properties, required) => ({ type: 'object', properties, ...(required ? { required } : {}) });
const str = (extra = {}) => ({ type: 'string', ...extra });
const int = (extra = {}) => ({ type: 'integer', ...extra });
const bool = { type: 'boolean' };
const num = (extra = {}) => ({ type: 'number', ...extra });
const money = { type: 'integer', description: 'Whole Pakistani rupees.' };
const pathParam = (name, description) => ({ name, in: 'path', required: true, description, schema: ref('ObjectId') });
const pageParams = [
  { name: 'page', in: 'query', schema: int({ minimum: 1 }) },
  { name: 'limit', in: 'query', schema: int({ minimum: 1, maximum: 50 }) },
];
const paged = (item) => ({ allOf: [ref('Pagination'), obj({ items: { type: 'array', items: item } })] });

const ERRORS = { 400: 'BadRequest', 401: 'Unauthorized', 403: 'Forbidden', 404: 'NotFound', 409: 'Conflict', 429: 'TooManyRequests' };

/**
 * One operation. `ok` is [status, description, schema]; `errors` lists the error statuses it can return.
 * `roles` fills x-roles; pass `open: true` for a route that needs no session.
 */
function op(tag, operationId, summary, { description, params = [], body, multipart, ok = [200, 'Done.', ref('Ok')], errors = [401], roles, open = false } = {}) {
  const [status, okDescription, schema] = ok;
  return {
    tags: [tag],
    summary,
    ...(description ? { description } : {}),
    operationId,
    security: open ? [] : session,
    ...(roles ? { 'x-roles': roles } : {}),
    ...(params.length ? { parameters: params } : {}),
    ...(body
      ? {
          requestBody: {
            required: true,
            content: multipart
              ? { 'multipart/form-data': { schema: obj({ data: str({ description: 'The JSON fields, as a string.' }), ...multipart }) }, ...json(body) }
              : json(body),
          },
        }
      : {}),
    responses: {
      [status]: { description: okDescription, ...(schema ? { content: json(schema) } : {}) },
      ...Object.fromEntries(errors.map((code) => [code, err(ERRORS[code])])),
    },
  };
}

export const tags = [
  { name: 'Security', description: 'Two-step verification with an authenticator app, signed-in devices and Google sign-in.' },
  { name: 'Wallet', description: 'The in-app wallet: balance, ledger, top-ups, promo codes and provider withdrawals. Amounts are whole rupees.' },
  { name: 'Jobs', description: 'A hired job after an offer is accepted: escrow payment, live progress, rescheduling, tips, invoices and rating the customer.' },
  { name: 'Disputes', description: 'Formal complaints about a hired job. Money in escrow is frozen until an admin decides.' },
  { name: 'Finance', description: 'Admin: revenue, escrow, withdrawals, promo codes, platform settings, audit log and exports.' },
];

export const schemas = {
  LiveLocation: {
    type: ['object', 'null'],
    description: 'Latest position of the provider while on the way, with the road ETA to the job.',
    properties: {
      requestId: str(),
      lat: num(),
      lng: num(),
      accuracy: { type: ['number', 'null'], description: 'GPS accuracy in metres.' },
      heading: { type: ['number', 'null'] },
      at: str({ format: 'date-time' }),
      etaMin: { type: ['integer', 'null'] },
      distanceKm: { type: ['number', 'null'] },
      etaSource: str({ enum: ['osrm', 'estimate'] }),
      route: { type: ['array', 'null'], items: { type: 'array', items: num() }, description: '[lat, lng] pairs of the road route.' },
      nearby: { ...bool, description: 'Within about 100 m of the job.' },
    },
  },
  Payment: obj({
    id: ref('ObjectId'),
    method: str({ enum: ['wallet', 'cash'] }),
    status: str({ enum: ['held', 'released', 'refunded', 'partially_refunded', 'cash_due', 'cash_paid', 'cancelled'], description: '"held" means the money is in escrow.' }),
    amount: { ...money, description: 'The agreed price.' },
    discount: money,
    promoCode: str(),
    customerPays: money,
    feePercent: { type: 'number', description: 'Provider and admin only.' },
    fee: { ...money, description: 'Platform commission. Provider and admin only.' },
    providerReceives: { ...money, description: 'Provider and admin only.' },
    refundAmount: money,
    tip: money,
    disputed: bool,
    invoiceNo: str({ examples: ['LF-2026-000042'] }),
    heldAt: { type: ['string', 'null'], format: 'date-time' },
    releasedAt: { type: ['string', 'null'], format: 'date-time' },
    refundedAt: { type: ['string', 'null'], format: 'date-time' },
    createdAt: str({ format: 'date-time' }),
  }),
  Transaction: obj({
    id: ref('ObjectId'),
    type: str({
      enum: ['topup', 'escrow_hold', 'escrow_refund', 'earning', 'commission', 'payout', 'payout_reversal', 'tip_sent', 'tip_received', 'referral_bonus', 'dispute_refund', 'dispute_clawback', 'adjustment'],
    }),
    amount: { ...money, description: 'Signed: positive is money in, negative is money out.' },
    balanceAfter: money,
    note: str(),
    reference: str(),
    request: { type: ['object', 'null'], properties: { id: ref('ObjectId'), title: str() } },
    createdAt: str({ format: 'date-time' }),
  }),
  WalletSummary: obj({
    balance: money,
    currency: str({ enum: ['PKR'] }),
    inEscrow: { ...money, description: 'Customer: money held for jobs in progress. Provider: earnings waiting for the customer to confirm.' },
    pendingPayouts: money,
    earnedThisMonth: money,
    earnedTotal: money,
    spentThisMonth: money,
    recent: { type: 'array', items: ref('Transaction') },
    referral: obj({ code: str(), bonus: money, invited: int(), rewarded: int() }),
    limits: obj({ minPayout: money, maxTopup: money, commissionPercent: { type: 'number' } }),
    gateway: str({ description: '"sandbox" approves every top-up except the token `tok_decline`.' }),
  }),
  Payout: obj({
    id: ref('ObjectId'),
    amount: money,
    method: str({ enum: ['bank', 'jazzcash', 'easypaisa'] }),
    accountTitle: str(),
    accountLast4: str(),
    status: str({ enum: ['requested', 'paid', 'rejected'] }),
    note: str(),
    reference: str(),
    createdAt: str({ format: 'date-time' }),
    processedAt: { type: ['string', 'null'], format: 'date-time' },
    provider: obj({ id: ref('ObjectId'), name: str(), avatar: str(), email: str() }),
  }),
  Invoice: obj({
    number: str(),
    issuedAt: str({ format: 'date-time' }),
    status: str(),
    method: str(),
    request: obj({ id: ref('ObjectId'), title: str(), category: str(), area: str(), city: str(), completedAt: { type: ['string', 'null'] } }),
    customer: obj({ name: str(), email: str(), phone: str(), city: str() }),
    provider: obj({ name: str(), email: str(), phone: str(), city: str(), headline: str() }),
    lines: { type: 'array', items: obj({ label: str(), detail: str(), amount: money }) },
    total: money,
    refunded: money,
    warrantyDays: int(),
    includesMaterials: bool,
    fee: money,
    feePercent: { type: 'number' },
    providerReceives: money,
  }),
  Dispute: obj({
    id: ref('ObjectId'),
    request: obj({ id: ref('ObjectId'), title: str(), status: str() }),
    customer: ref('UserSummary'),
    provider: ref('UserSummary'),
    openedBy: str({ enum: ['customer', 'provider'] }),
    myRole: str({ enum: ['customer', 'provider', 'admin'] }),
    reason: str({ enum: ['not_completed', 'poor_quality', 'overcharged', 'no_show', 'damage', 'payment', 'behaviour', 'other'] }),
    description: str(),
    status: str({ enum: ['open', 'resolved'] }),
    resolution: { type: ['string', 'null'], enum: ['refund_full', 'refund_partial', 'release', 'no_action', null] },
    refundAmount: money,
    resolutionNote: str(),
    resolvedAt: { type: ['string', 'null'], format: 'date-time' },
    createdAt: str({ format: 'date-time' }),
    evidenceCount: int(),
    commentCount: int(),
    evidence: { type: 'array', items: str({ description: 'URL of a private image; needs the session cookie.' }) },
    comments: { type: 'array', items: obj({ id: ref('ObjectId'), role: str({ enum: ['customer', 'provider', 'admin'] }), text: str(), mine: bool, createdAt: str({ format: 'date-time' }) }) },
    payment: { anyOf: [ref('Payment'), { type: 'null' }] },
  }),
  DisputeEnvelope: obj({ dispute: ref('Dispute') }),
  SavedAddress: obj({ id: ref('ObjectId'), label: str(), city: str(), area: str(), address: str(), lat: { type: 'number' }, lng: { type: 'number' } }),
  SavedAddressInput: obj(
    { label: str({ maxLength: 40 }), city: str(), area: str(), address: str({ maxLength: 200 }), lat: { type: 'number' }, lng: { type: 'number' } },
    ['label', 'city', 'area', 'lat', 'lng']
  ),
  AddressList: obj({ items: { type: 'array', items: ref('SavedAddress') } }),
  NotificationChannel: obj({ offers: bool, messages: bool, jobs: bool, payments: bool, account: bool }),
  DeviceSession: obj({
    id: ref('ObjectId'),
    device: str({ examples: ['Chrome on Windows'] }),
    ipHint: str({ description: 'Network prefix only, for example 203.0.113.x.' }),
    method: str({ enum: ['password', 'google', 'two_factor', 'signup', 'reset'] }),
    createdAt: str({ format: 'date-time' }),
    lastSeenAt: str({ format: 'date-time' }),
    current: bool,
  }),
  Promo: obj({
    id: ref('ObjectId'),
    code: str(),
    description: str(),
    kind: str({ enum: ['percent', 'fixed'] }),
    value: int(),
    maxDiscount: { type: ['integer', 'null'] },
    minAmount: money,
    usageLimit: { type: ['integer', 'null'] },
    used: int(),
    firstJobOnly: bool,
    expiresAt: { type: ['string', 'null'], format: 'date-time' },
    active: bool,
    createdAt: str({ format: 'date-time' }),
  }),
  PlatformSettings: obj({
    commissionPercent: { type: 'number', minimum: 0, maximum: 30 },
    minPayout: money,
    referralBonus: money,
    maxTopup: money,
    announcement: obj({ active: bool, text: str({ maxLength: 200 }), tone: str({ enum: ['info', 'success', 'warning'] }) }),
  }),
  AuditEntry: obj({ id: ref('ObjectId'), actor: str(), action: str(), targetType: str(), targetId: str(), summary: str(), createdAt: str({ format: 'date-time' }) }),
};

const requestId = pathParam('id', 'Request id.');
const partyNote = 'Only the customer who posted the request and the provider hired for it can call this.';

export const paths = {
  /* ---------- Security ---------- */
  '/auth/google': {
    post: op('Security', 'signInWithGoogle', 'Sign in or sign up with Google', {
      description:
        'Takes the ID token from Google Identity Services. If the Google address has no LocalFix account and no `role` is sent, the answer is 409 with `error.code` = `needs_role`; repeat the call with a role to create the account. Available only when the server has `GOOGLE_CLIENT_ID` set (see `GET /meta`).',
      open: true,
      body: obj({ credential: str(), role: str({ enum: ['customer', 'provider'] }), city: str(), referralCode: str() }, ['credential']),
      ok: [200, 'Signed in. 201 when a new account was created.', obj({ user: ref('SelfUser'), created: bool })],
      errors: [400, 401, 403, 409, 429],
    }),
  },
  '/auth/2fa/verify': {
    post: op('Security', 'verifyTwoFactor', 'Finish logging in with a two-step code', {
      description: 'When `POST /auth/login` answers `{ twoFactorRequired: true, ticket }`, send the ticket with the 6-digit authenticator code or a recovery code. The ticket is valid for 5 minutes.',
      open: true,
      body: obj({ ticket: str(), code: str() }, ['ticket', 'code']),
      ok: [200, 'Signed in.', ref('UserEnvelope')],
      errors: [400, 401, 403, 429],
    }),
  },
  '/auth/2fa/setup': {
    post: op('Security', 'setupTwoFactor', 'Start two-step verification setup', {
      description: 'Creates a new secret and returns it as a QR code. Nothing is switched on until `POST /auth/2fa/enable` confirms a code.',
      ok: [200, 'The secret to add to an authenticator app.', obj({ secret: str(), otpauthUrl: str(), qr: str({ description: 'PNG data URL of the QR code.' }) })],
      errors: [401, 409],
    }),
  },
  '/auth/2fa/enable': {
    post: op('Security', 'enableTwoFactor', 'Turn on two-step verification', {
      body: obj({ code: str({ examples: ['123456'] }) }, ['code']),
      ok: [200, 'Enabled. The recovery codes are shown only this once.', obj({ ok: bool, backupCodes: { type: 'array', items: str() }, user: ref('SelfUser') })],
      errors: [400, 401, 409],
    }),
  },
  '/auth/2fa/disable': {
    post: op('Security', 'disableTwoFactor', 'Turn off two-step verification', {
      description: 'Needs the account password or a current authenticator code.',
      body: obj({ password: str(), code: str() }),
      ok: [200, 'Disabled.', obj({ ok: bool, user: ref('SelfUser') })],
      errors: [400, 401],
    }),
  },
  '/auth/sessions': {
    get: op('Security', 'listSessions', 'List signed-in devices', { ok: [200, 'Devices, most recently used first.', obj({ items: { type: 'array', items: ref('DeviceSession') } })] }),
  },
  '/auth/sessions/revoke-others': {
    post: op('Security', 'revokeOtherSessions', 'Sign out every other device', {}),
  },
  '/auth/sessions/{id}': {
    delete: op('Security', 'revokeSession', 'Sign out one device', {
      params: [pathParam('id', 'Session id.')],
      ok: [200, 'Signed out.', obj({ ok: bool, signedOut: { ...bool, description: 'True when it was the device making this call.' } })],
      errors: [401, 404],
    }),
  },

  /* ---------- Account lists and preferences ---------- */
  '/users/me/favorites': {
    get: op('Account', 'listFavorites', 'List saved providers', { roles: ['customer'], ok: [200, 'Saved providers, most recently saved first.', obj({ items: { type: 'array', items: ref('ProviderCard') } })], errors: [401, 403] }),
  },
  '/users/me/favorites/{id}': {
    put: op('Account', 'addFavorite', 'Save a provider', { roles: ['customer'], params: [pathParam('id', 'Provider id.')], ok: [200, 'Saved.', obj({ ok: bool, favorite: bool })], errors: [401, 403, 404, 409] }),
    delete: op('Account', 'removeFavorite', 'Remove a saved provider', { roles: ['customer'], params: [pathParam('id', 'Provider id.')], ok: [200, 'Removed.', obj({ ok: bool, favorite: bool })], errors: [401, 403] }),
  },
  '/users/me/blocked': {
    get: op('Account', 'listBlocked', 'List blocked people', { ok: [200, 'People you have blocked.', obj({ items: { type: 'array', items: ref('UserSummary') } })] }),
  },
  '/users/me/blocked/{id}': {
    put: op('Account', 'blockUser', 'Block a person', {
      description: 'Stops messages, offers and invitations in both directions. The other person is not told.',
      params: [pathParam('id', 'User id.')],
      ok: [200, 'Blocked.', obj({ ok: bool, blocked: bool })],
      errors: [400, 401, 404, 409],
    }),
    delete: op('Account', 'unblockUser', 'Unblock a person', { params: [pathParam('id', 'User id.')], ok: [200, 'Unblocked.', obj({ ok: bool, blocked: bool })] }),
  },
  '/users/me/addresses': {
    get: op('Account', 'listAddresses', 'List saved addresses', { ok: [200, 'Saved addresses.', ref('AddressList')] }),
    post: op('Account', 'addAddress', 'Save an address', { body: ref('SavedAddressInput'), ok: [201, 'The updated list.', ref('AddressList')], errors: [400, 401, 409] }),
  },
  '/users/me/addresses/{id}': {
    patch: op('Account', 'updateAddress', 'Change a saved address', { params: [pathParam('id', 'Address id.')], body: ref('SavedAddressInput'), ok: [200, 'The updated list.', ref('AddressList')], errors: [400, 401, 404] }),
    delete: op('Account', 'deleteAddress', 'Delete a saved address', { params: [pathParam('id', 'Address id.')], ok: [200, 'The updated list.', ref('AddressList')] }),
  },
  '/users/me/phone/verification': {
    post: op('Account', 'startPhoneVerification', 'Send an SMS code to verify a phone number', {
      description:
        'Pakistani mobile numbers only; normalised to E.164. Sent through Twilio Verify when configured. Without Twilio (development), the response includes devCode so the flow can be tested.',
      roles: ['customer', 'provider'],
      body: obj({ phone: str({ example: '0300 1234567' }) }, ['phone']),
      ok: [202, 'Code sent.', obj({ phone: str(), channel: str({ enum: ['sms'] }), provider: str({ enum: ['twilio', 'development'] }), devCode: str() })],
      errors: [400, 401, 403, 409, 429],
    }),
  },
  '/users/me/phone/verification/check': {
    post: op('Account', 'checkPhoneVerification', 'Confirm the SMS code and mark the phone number verified', {
      roles: ['customer', 'provider'],
      body: obj({ code: str({ pattern: '^[0-9]{4,8}$' }) }, ['code']),
      ok: [200, 'Phone number verified.', obj({ user: ref('SelfUser') })],
      errors: [400, 401, 403, 429],
    }),
  },
  '/users/me/preferences': {
    patch: op('Account', 'updatePreferences', 'Change notification preferences and language', {
      description: 'In-app notifications always arrive. `email` and `push` say which groups may also be sent on those channels.',
      body: obj({ email: ref('NotificationChannel'), push: ref('NotificationChannel') }),
      ok: [200, 'The updated account.', ref('UserEnvelope')],
      errors: [400, 401],
    }),
  },

  /* ---------- Wallet ---------- */
  '/wallet': {
    get: op('Wallet', 'getWallet', 'Get the wallet summary', { roles: ['customer', 'provider'], ok: [200, 'Balance, escrow, month figures and the latest entries.', ref('WalletSummary')], errors: [401, 403] }),
  },
  '/wallet/transactions': {
    get: op('Wallet', 'listTransactions', 'List wallet transactions', {
      roles: ['customer', 'provider'],
      params: [...pageParams, { name: 'type', in: 'query', schema: str() }],
      ok: [200, 'Ledger entries, newest first.', paged(ref('Transaction'))],
      errors: [401, 403],
    }),
  },
  '/wallet/topup': {
    post: op('Wallet', 'topUpWallet', 'Add money to the wallet', {
      description: 'Charges the payment gateway and credits the wallet. Card details never reach this server: the client sends the token the gateway issued. The sandbox gateway approves any token except `tok_decline`, which returns 402. In production the sandbox gateway is off (403) unless `SANDBOX_PAYMENTS=true`.',
      roles: ['customer', 'provider'],
      body: obj({ amount: { ...money, minimum: 100 }, method: str({ enum: ['card', 'jazzcash', 'easypaisa', 'bank'] }), token: str() }, ['amount', 'method']),
      ok: [201, 'Money added.', obj({ transaction: ref('Transaction'), balance: money })],
      errors: [400, 401, 403, 429],
    }),
  },
  '/wallet/checkout': {
    post: op('Wallet', 'startCardCheckout', 'Start a card top-up on Stripe Checkout', {
      description:
        'Available when the server has STRIPE_SECRET_KEY. Creates a hosted Stripe Checkout session and returns its URL; the browser is redirected there, so card details never reach LocalFix. The wallet is credited by the signed webhook (POST /webhooks/stripe) or when the customer returns, whichever comes first, exactly once per session.',
      roles: ['customer', 'provider'],
      body: obj({ amount: { ...money, minimum: 200 } }, ['amount']),
      ok: [201, 'Checkout session created.', obj({ id: str({ description: 'Stripe Checkout session id (cs_...).' }), url: str({ format: 'uri' }) })],
      errors: [400, 401, 403, 429],
    }),
  },
  '/wallet/checkout/{sessionId}': {
    get: op('Wallet', 'confirmCardCheckout', 'Confirm a card top-up after returning from Stripe', {
      description: 'Reads the session from Stripe. If it is paid and belongs to the caller, credits the wallet (idempotent).',
      roles: ['customer', 'provider'],
      params: [{ name: 'sessionId', in: 'path', required: true, description: 'Stripe Checkout session id.', schema: str({ pattern: '^cs_(test|live)_' }) }],
      ok: [
        200,
        'Session state and the wallet balance.',
        obj({ status: str({ enum: ['paid', 'pending', 'expired', 'not_found'] }), credited: bool, amount: money, balance: money }),
      ],
      errors: [400, 401, 403],
    }),
  },
  '/wallet/payfast': {
    post: op('Wallet', 'startPayfastCheckout', 'Start a top-up on PayFast hosted checkout', {
      description:
        'Available when the server has PAYFAST_MERCHANT_ID and PAYFAST_SECURED_KEY. Gets a one-time access token from PayFast and returns the form the browser posts to PayFast, where the customer pays by card, JazzCash, Easypaisa or bank account. PayFast returns the customer to /payments/payfast/return and notifies /webhooks/payfast; both verify validation_hash and credit the stored amount exactly once per basket.',
      roles: ['customer', 'provider'],
      body: obj({ amount: { ...money, minimum: 100 }, method: str({ enum: ['card', 'jazzcash', 'easypaisa', 'bank'] }) }, ['amount']),
      ok: [201, 'Checkout form to post to PayFast.', obj({ basketId: str(), action: str({ format: 'uri' }), fields: obj({}) })],
      errors: [400, 401, 403, 429],
    }),
  },
  '/wallet/payfast/{basketId}': {
    get: op('Wallet', 'getPayfastCheckout', 'Status of a PayFast top-up', {
      description: 'Shows whether a PayFast basket of the caller is pending, paid or failed, with the wallet balance.',
      roles: ['customer', 'provider'],
      params: [{ name: 'basketId', in: 'path', required: true, description: 'Basket id returned when the checkout started.', schema: str({ pattern: '^LF[A-Z0-9]{8,30}$' }) }],
      ok: [200, 'Basket state and the wallet balance.', obj({ basketId: str(), status: str({ enum: ['pending', 'paid', 'failed'] }), amount: money, method: str(), message: str(), balance: money })],
      errors: [400, 401, 403],
    }),
  },
  '/wallet/promo/check': {
    post: op('Wallet', 'checkPromo', 'Check a promo code', {
      roles: ['customer', 'provider'],
      body: obj({ code: str(), amount: money }, ['code', 'amount']),
      ok: [200, 'The discount this code gives on that amount.', obj({ code: str(), description: str(), discount: money, total: money })],
      errors: [400, 401, 403],
    }),
  },
  '/wallet/payouts': {
    get: op('Wallet', 'listPayouts', 'List withdrawals', { roles: ['provider'], params: pageParams, ok: [200, 'Withdrawals, newest first.', paged(ref('Payout'))], errors: [401, 403] }),
    post: op('Wallet', 'requestPayout', 'Withdraw earnings', {
      description: 'The amount leaves the wallet immediately. An admin sends it to the account and marks the withdrawal paid, or rejects it and the money returns to the wallet.',
      roles: ['provider'],
      body: obj({ amount: money, method: str({ enum: ['bank', 'jazzcash', 'easypaisa'] }), accountTitle: str(), accountNumber: str({ description: 'Bank account, IBAN or mobile wallet number.' }) }, ['amount', 'method', 'accountTitle', 'accountNumber']),
      ok: [201, 'Withdrawal requested.', obj({ payout: ref('Payout'), balance: money })],
      errors: [400, 401, 403, 409, 429],
    }),
  },

  /* ---------- Hired jobs ---------- */
  '/requests/{id}/payment': {
    get: op('Jobs', 'getPayment', 'Get the payment for a job', {
      description: partyNote,
      params: [requestId],
      ok: [200, 'The payment, or null when no method has been chosen.', obj({ payment: { anyOf: [ref('Payment'), { type: 'null' }] }, amount: { type: ['integer', 'null'] }, walletBalance: money })],
      errors: [401, 403, 404],
    }),
    post: op('Jobs', 'payForJob', 'Choose how to pay for a job', {
      description:
        '`wallet` moves the agreed price from the customer wallet into escrow, where it stays until the customer confirms the job is complete. `cash` records that the provider is paid in person. A cash choice can be changed to `wallet` while the job is in progress. Returns 402 when the wallet balance is too low.',
      roles: ['customer'],
      params: [requestId],
      body: obj({ method: str({ enum: ['wallet', 'cash'] }), promoCode: str() }, ['method']),
      ok: [201, 'Payment set up.', obj({ payment: ref('Payment'), walletBalance: money })],
      errors: [400, 401, 403, 404, 409, 429],
    }),
  },
  '/requests/{id}/tip': {
    post: op('Jobs', 'tipProvider', 'Tip the provider', {
      description: 'From the customer wallet, once the job is completed. The whole tip goes to the provider. One tip per job.',
      roles: ['customer'],
      params: [requestId],
      body: obj({ amount: { ...money, minimum: 50 } }, ['amount']),
      ok: [201, 'Tip sent.', obj({ payment: ref('Payment'), walletBalance: money })],
      errors: [400, 401, 403, 404, 409, 429],
    }),
  },
  '/requests/{id}/invoice': {
    get: op('Jobs', 'getInvoice', 'Get the invoice for a job', { description: partyNote, params: [requestId], ok: [200, 'Invoice data, ready to print.', obj({ invoice: ref('Invoice') })], errors: [401, 403, 404] }),
  },
  '/requests/{id}/progress': {
    post: op('Jobs', 'updateProgress', 'Report live job progress', {
      description: 'The hired provider tells the customer where they are. The customer is notified at each step.',
      roles: ['provider'],
      params: [requestId],
      body: obj({ step: str({ enum: ['on_the_way', 'arrived', 'working'] }) }, ['step']),
      ok: [200, 'The updated request.', ref('RequestEnvelope')],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/requests/{id}/location': {
    post: op('Jobs', 'shareLocation', 'Share the provider\'s live position while on the way', {
      description:
        'Sent by the provider\'s browser every few seconds while progress is on_the_way. The server keeps only the latest point, computes the road ETA (OSRM, refreshed about every 30 s), pushes `job:location` to the customer over Socket.IO, and notifies the customer once when the provider is about 5 minutes away. The point is deleted when the provider arrives.',
      roles: ['provider'],
      params: [requestId],
      body: obj({ lat: num(), lng: num(), accuracy: num(), heading: num(), speed: num() }, ['lat', 'lng']),
      ok: [200, 'The live state the customer now sees.', obj({ live: ref('LiveLocation') })],
      errors: [400, 401, 403, 404, 409],
    }),
    get: op('Jobs', 'getLocation', 'Where the provider is now, with the ETA', {
      description: `${partyNote} Null when the provider is not on the way or the last position is older than 10 minutes.`,
      params: [requestId],
      ok: [200, 'The live state.', obj({ live: ref('LiveLocation') })],
      errors: [401, 403, 404],
    }),
  },
  '/requests/{id}/reschedule': {
    post: op('Jobs', 'proposeReschedule', 'Propose a new time for the visit', {
      description: `${partyNote} The time changes only when the other side accepts.`,
      params: [requestId],
      body: obj({ date: str({ format: 'date-time' }), note: str({ maxLength: 300 }) }, ['date']),
      ok: [200, 'The updated request.', ref('RequestEnvelope')],
      errors: [400, 401, 403, 404, 409, 429],
    }),
  },
  '/requests/{id}/reschedule/respond': {
    post: op('Jobs', 'answerReschedule', 'Accept or decline a proposed time', {
      params: [requestId],
      body: obj({ accept: bool }, ['accept']),
      ok: [200, 'The updated request.', ref('RequestEnvelope')],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/requests/{id}/provider-cancel': {
    post: op('Jobs', 'providerWithdraw', 'Withdraw from a job you were hired for', {
      description: 'The request re-opens, the offers that lost out become available again, and any money in escrow is refunded to the customer at once.',
      roles: ['provider'],
      params: [requestId],
      body: obj({ reason: str({ minLength: 5, maxLength: 300 }) }, ['reason']),
      ok: [200, 'Withdrawn.', obj({ ok: bool, requestId: ref('ObjectId') })],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/requests/{id}/invite': {
    post: op('Jobs', 'inviteProvider', 'Invite a provider to send an offer', {
      description: 'Up to 5 providers per open request. The provider is notified that they were asked by name.',
      roles: ['customer'],
      params: [requestId],
      body: obj({ providerId: ref('ObjectId') }, ['providerId']),
      ok: [201, 'Invited.', obj({ ok: bool, invited: int() })],
      errors: [400, 401, 403, 404, 409, 429],
    }),
  },
  '/requests/{id}/rate-customer': {
    post: op('Jobs', 'rateCustomer', 'Rate the customer after a job', {
      description: 'By the provider who did the job, once it is completed. Other providers see the customer average on future requests.',
      roles: ['provider'],
      params: [requestId],
      body: obj({ rating: int({ minimum: 1, maximum: 5 }), comment: str({ maxLength: 500 }) }, ['rating']),
      ok: [201, 'The updated request.', ref('RequestEnvelope')],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/requests/{id}/dispute': {
    post: op('Disputes', 'openDispute', 'Open a dispute about a job', {
      description: `${partyNote} Allowed while the job is in progress and for 14 days after it is completed. Money in escrow is frozen. Up to 4 photos can be attached as evidence; they are stored privately.`,
      params: [requestId],
      body: obj({ reason: str({ enum: ['not_completed', 'poor_quality', 'overcharged', 'no_show', 'damage', 'payment', 'behaviour', 'other'] }), description: str({ minLength: 20, maxLength: 2000 }) }, ['reason', 'description']),
      multipart: { evidence: { type: 'array', maxItems: 4, items: str({ format: 'binary' }) } },
      ok: [201, 'Dispute opened.', ref('DisputeEnvelope')],
      errors: [400, 401, 403, 404, 409, 429],
    }),
  },

  /* ---------- Disputes ---------- */
  '/disputes': {
    get: op('Disputes', 'listMyDisputes', 'List my disputes', { params: pageParams, ok: [200, 'Disputes you are part of, newest first.', paged(ref('Dispute'))] }),
  },
  '/disputes/{id}': {
    get: op('Disputes', 'getDispute', 'Get a dispute', { params: [pathParam('id', 'Dispute id.')], ok: [200, 'The dispute with its messages and evidence links.', ref('DisputeEnvelope')], errors: [401, 404] }),
  },
  '/disputes/{id}/evidence/{index}': {
    get: op('Disputes', 'getDisputeEvidence', 'Download a piece of evidence', {
      description: 'Streams one private evidence image to the two parties and admins.',
      params: [pathParam('id', 'Dispute id.'), { name: 'index', in: 'path', required: true, description: 'Position of the image, starting at 0.', schema: int({ minimum: 0 }) }],
      ok: [200, 'A WebP image.'],
      errors: [401, 404],
    }),
  },
  '/disputes/{id}/comments': {
    post: op('Disputes', 'commentOnDispute', 'Add a message to a dispute', {
      params: [pathParam('id', 'Dispute id.')],
      body: obj({ text: str({ minLength: 2, maxLength: 1500 }) }, ['text']),
      ok: [201, 'The updated dispute.', ref('DisputeEnvelope')],
      errors: [400, 401, 404, 409, 429],
    }),
  },

  /* ---------- Admin: finance and governance ---------- */
  '/admin/finance': {
    get: op('Finance', 'getFinanceOverview', 'Get the finance overview', {
      roles: ['admin'],
      ok: [
        200,
        'Revenue, escrow, wallets, withdrawals and a 14-day series.',
        obj({
          commissionPercent: { type: 'number' },
          gmv: { ...money, description: 'Total value of settled jobs.' },
          jobsPaid: int(),
          commission: money,
          promoCost: money,
          netRevenue: money,
          tips: money,
          averageJob: money,
          byMethod: { type: 'object', additionalProperties: obj({ amount: money, jobs: int() }) },
          escrowHeld: obj({ amount: money, jobs: int() }),
          walletBalances: money,
          commissionOwed: money,
          pendingPayouts: obj({ amount: money, count: int() }),
          paidOut: money,
          openDisputes: int(),
          daily: { type: 'array', items: obj({ day: str({ format: 'date' }), gmv: money, commission: money }) },
          topEarners: { type: 'array', items: obj({ id: ref('ObjectId'), name: str(), avatar: str(), total: money, jobs: int() }) },
        }),
      ],
      errors: [401, 403],
    }),
  },
  '/admin/transactions': {
    get: op('Finance', 'adminListTransactions', 'List all wallet transactions', {
      roles: ['admin'],
      params: [...pageParams, { name: 'type', in: 'query', schema: str() }, { name: 'user', in: 'query', schema: ref('ObjectId') }],
      ok: [200, 'Ledger entries with their owner.', paged(ref('Transaction'))],
      errors: [401, 403],
    }),
  },
  '/admin/wallets/{userId}/adjust': {
    post: op('Finance', 'adjustWallet', 'Credit or debit a wallet by hand', {
      description: 'For goodwill credits and corrections. A reason is required and the change is written to the audit log.',
      roles: ['admin'],
      params: [pathParam('userId', 'User id.')],
      body: obj({ amount: { ...money, description: 'Signed, not zero.' }, note: str({ minLength: 5, maxLength: 200 }) }, ['amount', 'note']),
      ok: [201, 'Adjusted.', obj({ transaction: ref('Transaction'), balance: money })],
      errors: [400, 401, 403, 404],
    }),
  },
  '/admin/payouts': {
    get: op('Finance', 'adminListPayouts', 'List withdrawal requests', {
      roles: ['admin'],
      params: [...pageParams, { name: 'status', in: 'query', schema: str({ enum: ['requested', 'paid', 'rejected'] }) }],
      ok: [200, 'Withdrawals, waiting ones first.', paged(ref('Payout'))],
      errors: [401, 403],
    }),
  },
  '/admin/payouts/{id}': {
    patch: op('Finance', 'decidePayout', 'Mark a withdrawal paid or reject it', {
      description: 'Rejecting returns the money to the provider wallet and needs a reason.',
      roles: ['admin'],
      params: [pathParam('id', 'Withdrawal id.')],
      body: obj({ status: str({ enum: ['paid', 'rejected'] }), reference: str({ maxLength: 60 }), note: str({ maxLength: 300 }) }, ['status']),
      ok: [200, 'The updated withdrawal.', obj({ payout: ref('Payout') })],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/admin/payouts/{id}/account': {
    get: op('Finance', 'revealPayoutAccount', 'Show the full account number of a withdrawal', {
      description: 'Each look is recorded in the audit log.',
      roles: ['admin'],
      params: [pathParam('id', 'Withdrawal id.')],
      ok: [200, 'The account to pay.', obj({ accountNumber: str(), accountTitle: str(), method: str() })],
      errors: [401, 403, 404],
    }),
  },
  '/admin/disputes': {
    get: op('Finance', 'adminListDisputes', 'List disputes', {
      roles: ['admin'],
      params: [...pageParams, { name: 'status', in: 'query', schema: str({ enum: ['open', 'resolved'] }) }],
      ok: [200, 'Disputes, open ones first.', { allOf: [paged(ref('Dispute')), obj({ open: int() })] }],
      errors: [401, 403],
    }),
  },
  '/admin/disputes/{id}/resolve': {
    post: op('Finance', 'resolveDispute', 'Decide a dispute', {
      description:
        'Moves the money according to the decision. With escrow still held, a refund comes out of escrow and the rest goes to the provider less commission. After release, a refund is credited to the customer and taken back from the provider wallet.',
      roles: ['admin'],
      params: [pathParam('id', 'Dispute id.')],
      body: obj({ resolution: str({ enum: ['refund_full', 'refund_partial', 'release', 'no_action'] }), refundAmount: money, note: str({ minLength: 10, maxLength: 1000 }) }, ['resolution', 'note']),
      ok: [200, 'The resolved dispute.', ref('DisputeEnvelope')],
      errors: [400, 401, 403, 404, 409],
    }),
  },
  '/admin/promos': {
    get: op('Finance', 'listPromos', 'List promo codes', { roles: ['admin'], ok: [200, 'Promo codes, newest first.', obj({ items: { type: 'array', items: ref('Promo') } })], errors: [401, 403] }),
    post: op('Finance', 'createPromo', 'Create a promo code', { roles: ['admin'], body: ref('Promo'), ok: [201, 'Created.', obj({ promo: ref('Promo') })], errors: [400, 401, 403, 409] }),
  },
  '/admin/promos/{id}': {
    patch: op('Finance', 'updatePromo', 'Change a promo code', {
      roles: ['admin'],
      params: [pathParam('id', 'Promo code id.')],
      body: obj({ active: bool, description: str(), usageLimit: { type: ['integer', 'null'] }, expiresAt: { type: ['string', 'null'], format: 'date-time' } }),
      ok: [200, 'Updated.', obj({ promo: ref('Promo') })],
      errors: [400, 401, 403, 404],
    }),
    delete: op('Finance', 'deletePromo', 'Delete a promo code', {
      description: 'A code that has been used is switched off instead of deleted, so past invoices still make sense.',
      roles: ['admin'],
      params: [pathParam('id', 'Promo code id.')],
      ok: [200, 'Deleted or switched off.', obj({ ok: bool, deactivated: bool })],
      errors: [401, 403, 404],
    }),
  },
  '/admin/settings': {
    get: op('Finance', 'getSettings', 'Get the platform settings', { roles: ['admin'], ok: [200, 'Current settings.', obj({ settings: ref('PlatformSettings') })], errors: [401, 403] }),
    put: op('Finance', 'updateSettings', 'Change the platform settings', {
      description: 'Commission, withdrawal and top-up limits, the referral bonus and the site-wide announcement. A new commission applies to payments set up from then on.',
      roles: ['admin'],
      body: ref('PlatformSettings'),
      ok: [200, 'Updated settings.', obj({ settings: ref('PlatformSettings') })],
      errors: [400, 401, 403],
    }),
  },
  '/admin/audit': {
    get: op('Finance', 'listAuditLog', 'Read the audit log', {
      description: 'Every change made by an admin, kept for one year.',
      roles: ['admin'],
      params: [...pageParams, { name: 'q', in: 'query', schema: str({ maxLength: 60 }) }],
      ok: [200, 'Audit entries, newest first.', paged(ref('AuditEntry'))],
      errors: [401, 403],
    }),
  },
  '/admin/export/{kind}': {
    get: op('Finance', 'exportCsv', 'Download a CSV export', {
      roles: ['admin'],
      params: [{ name: 'kind', in: 'path', required: true, description: 'What to export.', schema: str({ enum: ['users', 'payments', 'transactions', 'requests'] }) }],
      ok: [200, 'A CSV file (UTF-8 with BOM, safe to open in a spreadsheet).'],
      errors: [401, 403, 404],
    }),
  },
};
