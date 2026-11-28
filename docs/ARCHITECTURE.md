# LocalFix architecture

LocalFix is a reverse-bidding marketplace for home repair services in Islamabad and Rawalpindi. A customer posts a job, ID-verified providers nearby send priced offers, and the customer compares them, chats, hires one and pays through an escrow wallet. This document describes how the system is built and why. It is written for engineers reviewing or extending the code.

Related documents: [API guide](API.md), [runbook](RUNBOOK.md), [architecture decision records](adr/README.md).

## 1. Goals and constraints

| Goal | How the design addresses it |
| --- | --- |
| Trust between strangers | ID verification before a provider can quote, reviews only from completed jobs, the exact address revealed only to the hired provider, escrow payments, disputes handled by a person |
| Works on cheap phones and weak networks | Mobile-first responsive client, code-split routes, WebP images, service worker with an offline app shell, PWA install |
| Zero-setup development | `npm run dev` starts an embedded MongoDB and seeds demo data; no third-party account is required |
| Production-grade operation | Versioned REST API with an OpenAPI contract test, structured logs with request ids, Prometheus metrics, health and readiness probes, Docker image, CI |
| Bilingual audience | English and Urdu with right-to-left layout |

Hard constraints: a three-person student team, one deployable unit, free-tier hosting (Render plus MongoDB Atlas), and no merchant account (payments run against a sandbox gateway).

## 2. System context and containers

```mermaid
flowchart LR
  subgraph Browser["Browser or installed PWA"]
    SPA["React 19 SPA<br/>Vite build, Tailwind v4"]
    SW["Service worker<br/>offline shell, caching, push"]
  end

  subgraph Server["LocalFix server, one Node 22 process"]
    API["Express 5 REST API<br/>/api/v1 and /api"]
    IO["Socket.IO<br/>realtime events"]
    STATIC["Static hosting<br/>client/dist and /uploads"]
  end

  DB[("MongoDB<br/>Atlas in production,<br/>embedded in development")]
  DISK[("Upload volume<br/>public WebP images and<br/>private ID documents")]

  subgraph External["Third-party services, all optional"]
    GMAPS["Google Places API"]
    OSM["Photon and Nominatim<br/>OpenStreetMap geocoding"]
    OSRM["OSRM routing"]
    METEO["Open-Meteo weather"]
    GID["Google Identity Services"]
    PUSH["Browser push services<br/>VAPID Web Push"]
    CLAUDE["Anthropic Claude API<br/>request assistant"]
    SMTP["SMTP server"]
  end

  SPA -- "HTTPS JSON, session cookie" --> API
  SPA -- "WebSocket, same cookie" --> IO
  SW -- "cached GETs" --> STATIC
  API --> DB
  IO --> DB
  API --> DISK
  API --> GMAPS
  API --> OSM
  API --> OSRM
  API --> METEO
  API -- "verify ID token against Google keys" --> GID
  API --> PUSH
  API --> CLAUDE
  API --> SMTP
  PUSH -. "notification" .-> SW
```

Everything runs in one Node process: the REST API, the Socket.IO server and, in production, the static React build. The browser only ever talks to one origin (in development Vite proxies `/api`, `/uploads` and `/socket.io` to the API), so the session cookie and the WebSocket are same-origin and no CORS is opened.

Every third-party call goes out from the server, never from the browser. API keys stay server-side, the Content Security Policy can stay strict, and each integration degrades gracefully when it is missing or down (see section 9).

## 3. Repository layout

```
client/                React SPA
  src/pages/           route components, lazy-loaded (50 routes in App.jsx)
  src/components/      shared UI: ui/ primitives, layout/, job/, wallet/, platform/
  src/context/         Auth, AppData, Realtime (socket), Theme, Toast
  src/lib/             api client, i18n, formatting, hooks, push
  src/locales/ur.js    Urdu dictionary
  public/sw.js         service worker
server/
  src/app.js           Express app: security headers, request id, parsers, routes, static
  src/index.js         process entry: DB connect, auto-seed, HTTP + Socket.IO, shutdown
  src/routes/          one router per resource; routes/index.js lists every mount (MOUNTS)
  src/middleware/      auth, security (CSRF header, rate limits, sanitising), validate (zod), upload, error
  src/services/        business logic: payments, wallet, marketplace, notify, push, sessions, assistant, ...
  src/models/          Mongoose schemas
  src/integrations/    third-party adapters behind the resilient upstream client
  src/docs/            OpenAPI 3.1 document, served at /api/docs
  src/socket/          Socket.IO authentication, rooms, presence
  src/seed/            demo data
  tests/               node:test suites run against an in-memory MongoDB
docs/                  this document, ADRs, API guide, runbook
```

## 4. Backend layering

```mermaid
flowchart TB
  R["routes/*.js<br/>HTTP shape: params, zod schemas, status codes"]
  M["middleware/*.js<br/>auth, roles, rate limits, validation, uploads"]
  S["services/*.js<br/>payments, wallet, marketplace, notify, sessions, push, assistant, audit, settings"]
  I["integrations/*.js<br/>geocoding, routing, weather via upstream.js"]
  MO["models/*.js<br/>Mongoose schemas and indexes"]
  U["utils/*.js<br/>http errors, tokens, totp, mailer, serialize"]
  R --> M
  R --> S
  R --> I
  S --> MO
  S --> U
  R --> MO
  I --> U
```

- Routes own the HTTP contract. Each handler validates input with a zod schema through `middleware/validate.js`, checks ownership (for example `sameId(r.customer, req.user._id)`), and calls a service for anything with side effects beyond one document.
- Services own the rules that must hold no matter which route triggers them. `services/payments.js` is the only code that creates or changes a `Payment`; `services/wallet.js#move` is the only code that changes a wallet balance; `services/notify.js` writes the notification, emits it over the socket and sends push and email according to the user's preferences.
- Models hold schema-level invariants (enums, length limits, unique and geospatial indexes). The unique index on `Offer {request, provider}` guarantees one offer per provider per job; the unique index on `Payment.request` guarantees one payment per job; `Review.request` is unique so a job can be reviewed once.
- `utils/serialize.js` and per-service `serialize*` functions shape responses, so internal fields (password hash, 2FA secret, payout account numbers, exact addresses for non-parties) never leave the server by accident.

## 5. Request lifecycle

Every API request passes the same pipeline (`server/src/app.js`):

1. `helmet` sets a strict Content Security Policy (`script-src 'self'`; Google's sign-in script is allowed only when `GOOGLE_CLIENT_ID` is set), HSTS in production, `frame-ancestors 'none'` and related headers. `x-powered-by` is disabled.
2. `compression` gzips responses.
3. Correlation id: a sane incoming `X-Request-Id` is kept, otherwise a UUID is generated. It is echoed on the response, attached to every log line for the request, and included in the body of any 5xx error so a user report can be traced.
4. Body parsers with a 200 KB limit, cookie parser, and `sanitizeInput`, which strips keys starting with `$`, containing `.`, or named `__proto__`, `constructor` or `prototype` (NoSQL operator injection and prototype pollution).
5. `/api/v1` and `/api` (alias used by the web client) go through `apiLimiter` (400 requests per minute per IP), `requireAjaxHeader` (state-changing requests must send `X-Requested-With` or an `Authorization` header), and `loadUser`, which resolves the session cookie or bearer token into `req.user`.
6. The router chain in `routes/index.js` (`MOUNTS`). Route-level guards: `requireAuth`, `requireRole`, `requireVerifiedEmail`, `requireVerifiedProvider`, `authLimiter` (20 per 15 minutes on sign-in, registration and password flows), `writeLimiter` (40 per minute on writes such as offers, reviews, top-ups).
7. Handlers are `async`; Express 5 forwards rejected promises to `errorHandler`, which maps `HttpError`, `ZodError`, Mongoose validation and cast errors, duplicate keys, Multer errors and body-parser errors to one envelope:

```json
{ "error": { "message": "Enter a whole number of rupees.", "fields": { "amount": "Enter a whole number of rupees." } } }
```

Unexpected failures return 500 with a generic message and `requestId`, and are logged with the stack trace. Unknown `/api` paths return a 404 in the same envelope.

## 6. Data model

MongoDB with Mongoose. Money is stored in whole rupees as integers. Times are UTC `Date`s.

```mermaid
erDiagram
  USER ||--o{ SERVICE_REQUEST : "posts"
  USER ||--o{ OFFER : "sends, as provider"
  SERVICE_REQUEST ||--o{ OFFER : "receives"
  SERVICE_REQUEST }o--|| CATEGORY : "belongs to"
  SERVICE_REQUEST ||--o| PAYMENT : "is paid by"
  SERVICE_REQUEST ||--o| REVIEW : "is reviewed by"
  SERVICE_REQUEST ||--o{ DISPUTE : "may have"
  SERVICE_REQUEST ||--o{ CONVERSATION : "has chats"
  CONVERSATION ||--o{ MESSAGE : "contains"
  USER ||--|| WALLET : "owns"
  USER ||--o{ TRANSACTION : "ledger lines"
  PAYMENT ||--o{ TRANSACTION : "moves money via"
  USER ||--o{ PAYOUT : "requests, as provider"
  USER ||--o{ SESSION : "signed-in devices"
  USER ||--o{ NOTIFICATION : "receives"
  USER ||--o{ REPORT : "files"

  USER {
    ObjectId _id
    string role "customer, provider or admin"
    string email "unique"
    string status "active or suspended"
    number tokenVersion "bumped to revoke all tokens"
    object provider "profile, categories, verification, ratingAvg"
    object twoFactor "enabled, secret, backup code hashes"
    string googleId "unique, sparse"
  }
  SERVICE_REQUEST {
    ObjectId customer
    ObjectId category
    string status "open, assigned, completed, cancelled"
    string urgency "emergency, today, this_week, flexible"
    object location "city, area, private address, 2dsphere point"
    object budget "min, max"
    ObjectId acceptedOffer
    ObjectId assignedProvider
    string progress "scheduled to done"
    string paymentStatus "copy of Payment.status"
    array timeline "audit of job events"
  }
  OFFER {
    ObjectId request
    ObjectId provider
    number price
    number etaMinutes
    string status "pending, accepted, rejected, withdrawn"
    array history "previous prices"
  }
  PAYMENT {
    ObjectId request "unique"
    string method "wallet or cash"
    string status "held, released, refunded, partially_refunded, cash_due, cash_paid, cancelled"
    number amount
    number fee "commission"
    number discount "platform-funded promo"
    boolean disputed
    string invoiceNo "unique"
  }
  WALLET {
    ObjectId user "unique"
    number balance
  }
  TRANSACTION {
    ObjectId user
    string type "topup, escrow_hold, earning, commission, ..."
    number amount "signed"
    number balanceAfter
  }
  DISPUTE {
    ObjectId request
    string reason
    string status "open or resolved"
    string resolution "refund_full, refund_partial, release, no_action"
    array evidence "private files"
  }
```

Other collections: `Category`, `Review` (one per request, optional provider reply, can be hidden by moderators), `Conversation` and `Message` (per request and provider pair, unread counters on the conversation), `Notification`, `Report` (moderation queue: open, resolved, dismissed), `Session`, `AuditLog`, `Promo`, `Tip`, `Setting` (runtime platform settings such as `commissionPercent`), `PushSubscription`, `AnalyticsEvent` (anonymous page views and searches for the admin overview), `ContactMessage`.

Important indexes: `ServiceRequest.location.point` (2dsphere, for "near me" sorting), `{status, category, createdAt}` and `{location.city, status}` for the browse page, `Transaction {user, createdAt}` for statements, and a TTL index on `Session.expiresAt` so expired devices are removed by MongoDB.

## 7. Service request and offer lifecycle

```mermaid
stateDiagram-v2
  [*] --> open: customer posts request
  open --> assigned: customer accepts an offer
  open --> cancelled: customer cancels
  assigned --> completed: customer confirms completion
  assigned --> cancelled: customer cancels a hired job
  assigned --> open: provider drops out
  completed --> [*]
  cancelled --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> pending: provider sends offer
  pending --> pending: provider edits price, history kept
  pending --> accepted: customer accepts
  pending --> rejected: customer accepts another offer
  pending --> withdrawn: provider withdraws
  accepted --> withdrawn: provider drops out of the job
  rejected --> pending: job reopened after a drop-out
  withdrawn --> pending: provider re-submits
```

Rules worth knowing:

- Accepting an offer is a conditional update: `ServiceRequest.findOneAndUpdate({_id, customer, status: 'open'}, {status: 'assigned', ...})`. Two concurrent accepts cannot both win; the loser gets 409. All other pending offers are then marked `rejected`.
- When the hired provider drops out (`POST /requests/:id/provider-cancel`), the request returns to `open`, the rejected offers are revived to `pending`, any escrow is refunded and the other providers are notified, so the customer does not have to start over.
- The provider can mark the job done (`mark-done`) and report live progress (`on_the_way`, `arrived`, `working`), but only the customer can complete it. Completion settles the payment (section 8) and unlocks the review.
- The exact street address is stored on the request but serialised only for the owner, the assigned provider and admins. Other providers see city and area only.

## 8. Payments, escrow and the wallet ledger

### Ledger

Each user has one `Wallet` with a balance in whole rupees. The balance is changed only by `services/wallet.js#move(userId, amount, type, refs)`, which:

1. applies `$inc: {balance: amount}` with a guard `balance >= -amount` for debits in a single `findOneAndUpdate`, so the balance check and the update are atomic and two simultaneous payments cannot spend the same money;
2. writes a `Transaction` with the signed amount and `balanceAfter`.

Invariant: for every user, `wallet.balance` equals the sum of that user's transaction amounts, and each transaction's `balanceAfter` is the running total. A customer's balance never goes negative. A provider's may (commission owed on a cash job, or a claw-back after a dispute) and is netted against future earnings.

The ledger is single-entry per user rather than strict double-entry: money held in escrow and the platform's commission are not wallets. They are represented by the `Payment` document (`amount`, `fee`, `discount`, `refundAmount`) and can be reconciled from it. The admin Finance page reports gross value, commission, escrow currently held, pending payouts and promo spend from these documents.

### Payment state machine

```mermaid
stateDiagram-v2
  [*] --> held: customer pays from wallet, escrow_hold debit
  [*] --> cash_due: customer chooses cash
  cash_due --> held: customer upgrades to escrow during the job
  held --> released: customer confirms completion, earning credit minus commission
  held --> refunded: job cancelled or dispute refund in full
  held --> partially_refunded: dispute partial refund
  held --> released: dispute resolved with release
  released --> refunded: dispute after release, claw-back from provider
  released --> partially_refunded: partial claw-back after release
  cash_due --> cash_paid: completion, commission debited from provider
  cash_due --> cancelled: job cancelled
```

- Card top-up with Stripe (when `STRIPE_SECRET_KEY` is set): `POST /wallet/checkout` creates a hosted Stripe Checkout session in PKR and the browser is redirected to it, so card data never reaches LocalFix. The wallet is credited by the signed webhook `POST /webhooks/stripe` (raw body, signature checked with `STRIPE_WEBHOOK_SECRET`, mounted before the JSON parser and outside `/api`) or by `GET /wallet/checkout/:id` when the customer returns, whichever comes first. Both paths call `creditCheckoutSession`, which inserts a unique `ProcessedEvent` key (`checkout:<session id>`) before moving money, so webhook retries and the return path credit exactly once.
- Top-up through the sandbox (JazzCash, Easypaisa, bank, and cards when Stripe is off): `POST /wallet/topup` charges the payment gateway and, on success, credits the wallet with a `topup` transaction carrying the gateway reference. The gateway is pluggable (`setGateway`); the bundled sandbox approves every charge except the documented decline token `tok_decline`.
- Hold: `choosePayment` debits the customer first (`escrow_hold`). If the balance is too low the call fails with 402 before anything else changes. The `Payment` is then created or upgraded, and a promo code's discount is funded by the platform.
- Release: on completion `settleOnCompletion` credits the provider `amount - fee` as `earning` (fee = `commissionPercent` of the amount, 10 percent by default, changeable at runtime in Platform settings). A disputed payment is not released; it stays frozen for an admin.
- Cash: the platform records the job and debits the provider's commission (`commission`) at completion.
- Disputes: `resolveDisputeMoney` handles the three cases. Escrow still held: the refund comes out of escrow and the remainder, less commission, goes to the provider. Already released: the customer is credited (`dispute_refund`) and the provider is debited (`dispute_clawback`, allowed to go negative). Cash: only the decision is recorded.
- Payouts: a provider withdrawal debits the wallet at request time (`payout`). An admin marks it paid with a bank reference, or rejects it, which re-credits the wallet (`payout_reversal`). Only the last four digits of the account number are readable outside the admin payout view.
- Tips go wallet to wallet with no commission. Referral bonuses are credited to both parties after the invited customer's first completed job.

Consistency note: each money movement is an atomic single-document operation, and the order is chosen so a failure leaves the system safe (take the customer's money first, then create the payment record). Multi-document ACID transactions are not used because the embedded development database is a standalone server; enabling them on Atlas is listed under next steps.

## 9. Authentication, sessions and security

| Concern | Implementation |
| --- | --- |
| Passwords | bcrypt hashes (`bcryptjs`), `select: false` on the hash; identical error for unknown email and wrong password |
| Session token | JWT (HS256, `JWT_SECRET`, `SESSION_HOURS` default 12) in an `httpOnly`, `SameSite=Lax` cookie `lf_session`, `Secure` in production. Claims: `sub`, `role`, `tv` (token version), `sid` (device session id). Sliding refresh after one hour of activity. A bearer token in `Authorization` is also accepted for API clients. |
| Device sessions | Each sign-in creates a `Session` (device label from the User-Agent, truncated IP hint, method, 30-day expiry with a TTL index). `loadUser` and the Socket.IO handshake reject a token whose session is revoked. Users can list devices and sign out one or all others. A password change or reset, and an admin suspension, bump `tokenVersion`, which invalidates every token at once and force-disconnects the user's sockets. |
| Two-factor | TOTP per RFC 6238 implemented with Node's `crypto` (`utils/totp.js`), plus ten single-use recovery codes stored as hashes. With 2FA on, a correct password returns a five-minute `2fa` ticket instead of a session. |
| Google sign-in | The browser receives an ID token from Google Identity Services; the server verifies its signature against Google's published keys (cached for an hour), the issuer and the audience (`GOOGLE_CLIENT_ID`). Enabled only when the client id is configured. |
| CSRF | `SameSite=Lax` cookie plus the required `X-Requested-With` header on every non-GET request. A cross-site form cannot set custom headers, and a cross-origin `fetch` with one needs a CORS preflight that the server never approves. |
| Authorisation | Role guards on routes and ownership checks in handlers. Providers must be ID-verified by an admin before `POST /requests/:id/offers`; email verification is required before posting or quoting (enforced by default in development, and in production when SMTP is configured; overridable with `REQUIRE_EMAIL_VERIFICATION`). |
| Input | zod schemas on every body and query, Mongo-operator stripping, 200 KB JSON limit, uploads limited to JPEG, PNG and WebP up to 5 MB and re-encoded by `sharp`, which also rejects files that are not really images |
| Private files | ID documents and dispute evidence are written to `PRIVATE_UPLOAD_DIR`, which is never served statically; they stream through authorised endpoints with a path-traversal check |
| Exports | Admin CSV exports prefix cells starting with `=`, `+`, `-`, `@`, tab or carriage return with a quote, preventing formula injection in spreadsheet programs |
| Rate limits | 400/min per IP on the API, 40/min on writes, 20 per 15 min on authentication endpoints, a separate limit on the contact form |
| Audit | Admin actions (verifications, suspensions, dispute decisions, payouts, settings) are written to an audit log viewable in the admin console |

## 10. Realtime

Socket.IO shares the HTTP server. The handshake reads the same `lf_session` cookie and applies the same checks as `loadUser` (active user, token version, unrevoked session). Each socket joins a private room `user:<id>`; the server emits to rooms only, so a client never subscribes to someone else's data.

| Event | Sent to | When |
| --- | --- | --- |
| `request:new` | matching providers | a request is posted in their category, in their city or one of their service areas, or they are invited by name |
| `offer:new` | the customer | an offer arrives or changes |
| `request:updated` | customer, provider, revived bidders | status, progress, schedule or payment changes |
| `message:new`, `message:removed`, `conversation:read` | the other participant | chat activity |
| `typing` | the other participant only, after a membership check | typing indicator |
| `notification:new` | the user | any in-app notification |
| `account:updated` | the user | verification or account changes |

`presence:query` answers which of up to 50 user ids are online, based on an in-memory socket count. Suspending a user or changing a password force-disconnects their sockets. Web Push (VAPID) complements the socket: it reaches the device even when the app is closed.

## 11. Third-party integrations and resilience

All outbound HTTP goes through `integrations/upstream.js#createUpstream`, which gives each provider:

- a timeout (6 s by default) using `AbortController`;
- one retry with jittered backoff on network errors, timeouts, 5xx and 429, never on other 4xx;
- a circuit breaker that opens after 5 consecutive failures, skips the upstream for 30 s, then lets one half-open probe through;
- a TTL plus LRU cache (500 entries) with in-flight de-duplication of identical calls, and stale-if-error answers up to 24 hours old;
- an optional throttle (Nominatim's usage policy allows one request per second) and an identifying User-Agent.

| Feature | Primary | Fallback |
| --- | --- | --- |
| Address search | Google Places API (New) text search when `GOOGLE_MAPS_API_KEY` is set | Photon (OpenStreetMap) |
| Reverse geocoding | Google | Nominatim |
| Travel time to a job | OSRM public server | straight-line distance |
| Weather on the job day | Open-Meteo | card hidden |
| Request assistant | Anthropic Claude (`AI_MODEL`, 20 s timeout) when `ANTHROPIC_API_KEY` is set | built-in rule engine |
| Email | SMTP via nodemailer | printed to the server log, dev links shown on screen |
| Web Push | VAPID keys from env, or generated once and stored | in-app notifications only |
| Card payments | Stripe Checkout + signed webhooks when `STRIPE_SECRET_KEY` is set | sandbox gateway |
| Phone verification | Twilio Verify (SMS one-time code) when `TWILIO_*` keys are set | development verifier; the code is returned as `devCode` outside production |
| Error tracking | Sentry when `SENTRY_DSN` is set | structured logs only |

`EXTERNAL_APIS=false` turns every outbound call off; the test suite runs this way and injects fakes (`setUpstreamFetch`, `setAssistantClient`, `setPushSender`, `setGoogleVerifier`, `setGateway`). Breaker state and counters for each upstream are visible in `GET /api/health` and in Admin > Integrations.

## 12. Front end

- React 19 with React Router 7. All 50 page components are `lazy()` imports, so the first load ships only the shell and the current route.
- State: React context for auth, app data (categories, platform meta), realtime and theme, plus a small `useApi` hook for fetching with loading, error and reload. There is no global store; server data is refetched on socket events.
- Design system: CSS custom properties in `client/src/index.css` mapped into Tailwind v4 theme tokens (`bg-surface`, `text-ink`, `border-line`, `bg-accent`), light and dark values, and a shared component set in `components/ui`. See [ADR 0009](adr/0009-site-office-design-system.md).
- Accessibility: semantic landmarks, skip link, visible focus outlines, labelled form controls with `aria-describedby` errors, keyboard-operable menus, combobox and dialogs, `prefers-reduced-motion` support, WCAG AA contrast for text, and ESLint `jsx-a11y` in CI.
- Internationalisation: `lib/i18n.jsx` sets `lang` and `dir` on `<html>` and translates interface strings at the shared-component level through `tr()`, keyed by the English text, with the Urdu dictionary in `locales/ur.js`. Untranslated strings fall back to English, and user-written content is never translated. Prices, phone numbers, codes and email addresses are isolated left-to-right inside RTL text.
- PWA: web manifest, maskable icons and a service worker (`public/sw.js`): network-first navigations with the cached shell offline, cache-first hashed assets, stale-while-revalidate for images, fonts and four public API reads, network-only for everything private. The cache name is versioned so a deploy replaces old caches.

## 13. Performance

- Route-level code splitting; the map library (Leaflet) loads only on pages that show a map.
- Images: uploads are re-encoded to WebP by `sharp` (max 1600 px, quality 80); the hero uses `srcset` at 640, 960 and 1280 px with `fetchpriority="high"`; everything below the fold is `loading="lazy"`.
- Self-hosted variable fonts (no third-party font requests).
- `compression` for responses; hashed assets are served with `Cache-Control: public, max-age=31536000, immutable`, `index.html` and `sw.js` with `no-cache`.
- MongoDB queries use the compound and geospatial indexes listed above, with `lean()` on read paths and denormalised counters (`offerCount`, `lowestOffer`, unread counts, `paymentStatus`) to avoid aggregation on list pages.
- The two aggregate-heavy public reads (`/api/stats/public`, `/api/categories`) go through a 30-second in-process response cache (`utils/responseCache.js`) with request coalescing, invalidated on admin category edits. Measured on a laptop: 49 to 2,206 req/s and 507 to 4,400 req/s, p99 from 1.36 s to 55 ms (`server/LOADTEST.md`).

## 14. Observability

- Structured JSON logs (pino, `utils/logger.js`) with the request id on every line, so one request can be followed across handler, service and error output. Authorization headers, cookies and password fields are redacted. Level is set by `LOG_LEVEL` (default `info` in production, `debug` in development); tests are silent.
- `GET /metrics` (at the server root, outside `/api`) exposes Prometheus metrics from `utils/metrics.js`: `localfix_http_request_duration_seconds` (histogram by method, route template and status code; raw URLs are never used as labels), business counters `localfix_requests_created_total`, `localfix_offers_created_total` and `localfix_payments_total{event}`, the `localfix_socket_connections` gauge, and the default Node.js process metrics with the `localfix_` prefix. When `METRICS_TOKEN` is set, the endpoint requires `Authorization: Bearer <token>` (compared in constant time).
- `GET /api/health` is the liveness probe: always 200 while the process can answer, with the database state and each third-party integration's breaker state in the body, so an orchestrator restarts only a hung process. `GET /api/ready` is the readiness probe and returns 503 while MongoDB is not connected, so a load balancer stops routing to an instance that cannot serve.
- Error tracking: when `SENTRY_DSN` is set, unhandled errors are reported to Sentry with the request id (`SENTRY_TRACES_SAMPLE_RATE` enables performance tracing). Nothing is sent when it is unset, and never in tests.
- Graceful shutdown: on `SIGTERM` or `SIGINT` (and after an unhandled rejection or uncaught exception) the server stops accepting connections, closes sockets, lets in-flight requests finish for up to 10 seconds, then disconnects MongoDB, flushes logs and exits.
- Product metrics: the admin overview computes the success criteria from the project proposal (offers per request, median time to first offer, conversion to hire, rating, review rate, growth, repeat customers) from live data.

## 15. Testing strategy

| Layer | Tooling | What it covers |
| --- | --- | --- |
| API integration | `node:test` and supertest against `mongodb-memory-server` (`server/tests`) | public endpoints, security (CSRF header, injection, auth), the full customer and provider flow, wallet, escrow, disputes, withdrawals, 2FA and devices, Google sign-in, moderation, admin finance |
| Contract | `tests/platform.test.js` | walks every route registered in `MOUNTS` and asserts the OpenAPI document describes exactly those routes, no more and no fewer |
| Resilience | `tests/upstream.test.js` | caching, de-duplication, retry policy, timeouts, stale-on-error, circuit breaker, LRU eviction, with a fake fetch |
| Front-end unit | Vitest and Testing Library (`client/src/**/*.test.{js,jsx}`) | formatting helpers, the typo-tolerant category matcher, shared UI components and the request card, asserted through accessible roles and names |
| End-to-end | Playwright (`e2e/`) | browser flows against a real server on a throwaway database, including posting a request, receiving an offer, hiring and paying through escrow |
| Static | ESLint (React, hooks, jsx-a11y) and Prettier | correctness and accessibility lint, consistent formatting |

No test touches the internet: `EXTERNAL_APIS` is off and every third-party adapter has an injection point. CI (`.github/workflows/ci.yml`) runs lint, the API suite, the front-end unit tests, the production build and the end-to-end suite on every push and pull request.

## 16. Deployment

- Docker: a multi-stage `Dockerfile` builds the client on `node:22-slim`, then ships only the server with production dependencies and the built `client/dist`, runs as the unprivileged `node` user, and defines a `HEALTHCHECK` against `/api/health`.
- `docker-compose.yml` runs the app with a `mongo:7` container and named volumes for data and uploads.
- `render.yaml` is a one-click Render blueprint: Node 22 web service, generated `JWT_SECRET`, MongoDB Atlas via `MONGO_URI`, a persistent disk mounted at `/var/data` for uploads, and `/api/ready` as the health check, so a deploy only receives traffic once MongoDB is connected.
- Production refuses to start with the default development `JWT_SECRET`.

## 17. Known limitations and next steps

- Card payments run through Stripe Checkout when configured (test mode needs no merchant approval). Local wallets (JazzCash, Easypaisa) still use the sandbox gateway; a Pakistani gateway such as Safepay or PayFast would plug into the same `setGateway` seam and the same `ProcessedEvent` idempotency pattern. Refunds to the original card are not wired; refunds go back to the LocalFix wallet.
- No multi-document transactions; money operations rely on atomic single-document updates and safe ordering. On Atlas (a replica set) the hold, payment creation and release should move into `session.withTransaction`.
- Single instance. Socket.IO presence and rooms are in memory; running more than one instance needs the Redis adapter and sticky sessions. The rate limiter store is also in memory per instance.
- Uploads are on a local volume. Object storage (S3 or Cloudinary) with signed URLs is needed for horizontal scaling and for private documents.
- SMS is used for phone verification only (Twilio Verify); there is no SMS notification channel for job updates yet.
- Account recovery for 2FA relies on recovery codes; there is no admin-initiated 2FA reset in the console yet.
- Single region, single MongoDB cluster; backups depend on the Atlas plan.
- The Urdu translation covers shared components and navigation; long-form page copy is English.
