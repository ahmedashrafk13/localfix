# LocalFix

**A local services marketplace where providers compete for your job.**
Customers post a repair problem. ID-verified local providers send offers with a price, an arrival time and details. The customer compares the offers, negotiates in a real-time chat, hires one provider and reviews them after the job.

CS 313 Web Engineering group project: Ahmed Ashraf (team lead), Zaid Abbasi, Muhammad Abdullah.
Built with the **MERN** stack: MongoDB, Express, React and Node.js, plus Socket.IO for real-time features.

![CI](https://github.com/ahmedashrafk13/localfix/actions/workflows/ci.yml/badge.svg)

| | |
|---|---|
| ![Home](docs/screenshots/home.png) | ![Compare offers on a request](docs/screenshots/compare-offers.png) |
| ![Customer dashboard](docs/screenshots/customer-dashboard.png) | ![Wallet with escrow](docs/screenshots/wallet.png) |
| ![Admin console](docs/screenshots/admin-console.png) | ![Open requests in dark mode](docs/screenshots/dark-mode.png) |

## Engineering at a glance

| Area | What is in place |
|---|---|
| Architecture | Versioned REST API (`/api/v1`, OpenAPI 3.1 at `/api/docs`), service layer, Socket.IO realtime, PWA client. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and 11 [decision records](docs/adr/README.md). |
| Money | Wallet ledger, escrow on hire, release on completion, disputes, payouts. Card top-ups through **Stripe Checkout** with signed webhooks and exactly-once crediting; sandbox gateway when no keys are set. |
| Trust and security | ID verification, **Twilio Verify** SMS phone verification, TOTP 2FA, per-device sessions, Google sign-in, strict CSP, CSRF header, rate limits on every credential endpoint, private document storage. |
| Quality gates | **91 API tests** (in-memory MongoDB, OpenAPI contract test), **33 unit tests** (Vitest + Testing Library), **21 end-to-end tests** (Playwright: post, bid, hire, escrow, release; desktop and phone), ESLint with jsx-a11y, Prettier, all in [GitHub Actions](.github/workflows/ci.yml). |
| Operations | Structured JSON logs with request ids (pino), Prometheus `/metrics`, liveness `/api/health` and readiness `/api/ready`, optional Sentry, graceful shutdown. See [docs/RUNBOOK.md](docs/RUNBOOK.md). |
| Performance | Load-tested with autocannon; a coalescing response cache took the public stats endpoint from 49 to 2,206 req/s (p99 1.36 s to 55 ms). See [server/LOADTEST.md](server/LOADTEST.md). |
| Design | A "site office" design system: charcoal and safety yellow, Archivo / Inter / JetBrains Mono, 6 px controls, hairline rules, WCAG 2.1 AA contrast, light and dark. See [ADR 0009](docs/adr/0009-site-office-design-system.md). |

---

## Quick start (2 commands)

Requirements: **Node.js 20.11 or newer**. Nothing else is needed. You do not have to install MongoDB, because a local database starts automatically.

```bash
npm install && npm run install:all     # install root, server and client packages
npm run dev                            # API on :5000 + website on http://localhost:5173
```

Open **http://localhost:5173**.

- The first start downloads a MongoDB binary (about 280 MB, one time only).
- It then fills the database with sample data automatically.
- Data is stored in `server/.data/db` and survives restarts.

| Command | What it does |
|---|---|
| `npm run dev` | Development: Express API with auto-restart plus the Vite dev server with hot reload |
| `npm run build` | Installs everything and builds the React app into `client/dist` |
| `npm start` | Production-style: one Express server on :5000 serves the API, Socket.IO and the built React app |
| `npm run seed` | Wipes the database and reloads the sample data. This also works while the server is running. |
| `npm test` | 91 API tests on a throwaway in-memory database, with no outside network calls (`npm run test:all` runs lint, unit, build and end-to-end too) |

## Sample accounts

The **Log in** page has one-click buttons for each of these accounts.

| Role | Email | Password | What to try |
|---|---|---|---|
| Customer | `ayesha@localfix.test` | `Demo@1234` | Four offers to compare on "Kitchen sink pipe leaking". A job the electrician has marked done, ready for you to confirm. A completed AC job to review. Unread chat. |
| Customer | `bilal@localfix.test` | `Demo@1234` | A plumber is on the way (job in progress) |
| Provider (verified plumber) | `tariq@localfix.test` | `Demo@1234` | An active job to mark as done. A pending offer to edit or withdraw. New requests to bid on. Reviews to reply to. |
| Provider (pending check) | `moin@localfix.test` | `Demo@1234` | Waiting for admin verification, so cannot send offers yet |
| Provider (new) | `samina@localfix.test` | `Demo@1234` | Upload CNIC documents for verification |
| Admin | `admin@localfix.test` | `Admin@1234` | Success-criteria dashboard. One pending verification. Three open reports (spam request, advance-payment scam message, disputed review). Support inbox. |

All other sample users also use `Demo@1234`, for example `hira@`, `usman@`, `kashif@` and `rubina@localfix.test`.

On a production deployment (`NODE_ENV=production`) the admin account does **not** use `Admin@1234`: it gets `SEED_ADMIN_PASSWORD` (Render generates one; read it in the dashboard), or a one-time random password printed to the server log. Instant sandbox top-ups are also off in production unless `SANDBOX_PAYMENTS=true`. See [SECURITY_AUDIT.md](SECURITY_AUDIT.md).
The sample data contains:

- 28 users
- 10 service categories
- 95 requests
- 138 offers
- 48 reviews
- 15 chats
- 6 maintenance articles
- 14 days of analytics

All of it is generated relative to the current time, so it always looks fresh. Every person in it is fictional.

---

## Feature map (SRS functional requirements)

| SRS | Requirement | Where it is implemented |
|---|---|---|
| FR1 | Register and log in as Customer or Provider; email verification; password reset | `server/src/routes/auth.js`, `client/src/pages/auth/*` |
| FR2 | Create a request with category, description, location (map pin) and up to 5 photos | 3-step wizard `PostRequest.jsx`, which autosaves a draft to localStorage; `POST /api/requests` |
| FR3 | Providers browse and filter requests by category, city, area, urgency, date, distance and keyword | `BrowseRequests.jsx` with list and map views; `GET /api/requests` |
| FR4 | Submit, edit and withdraw offers (price, ETA, details, warranty, materials) | `OfferForm.jsx`, `routes/offers.js`. The edit history is shown to the customer. |
| FR5 | Compare offers by price, rating, experience and arrival, with sorting and filters | `OfferComparison.jsx` with card and table views and Lowest price / Fastest / Top rated highlights |
| FR6 | Real-time chat per request | `Messages.jsx` with Socket.IO: typing indicator, read receipts, system notes for offer changes |
| FR7 | Accept one offer; status goes Open → Assigned → Completed or Cancelled; other bidders notified | `POST /api/offers/:id/accept`. A race-safe update guarantees only one acceptance. |
| FR8 | Provider profile: services, areas, certifications, work gallery, weekly availability | `EditProfile.jsx`, `Availability.jsx`, public `ProviderProfile.jsx` |
| FR9 | Rate and review after completion; provider average updates; provider can reply | `POST /api/requests/:id/review`, `ReviewCard.jsx` |
| FR10 | Notifications for offers, messages and status changes | Stored and pushed live: bell menu, toasts, `/notifications` page |
| FR11 | Admins verify providers, suspend accounts, remove content and manage categories | `client/src/pages/admin/*`, `server/src/routes/admin.js` |
| FR12 | Report a provider, request, message or review | `ReportDialog.jsx`, `POST /api/reports`, admin reports queue |

Extras that support the proposal:

- **Success criteria dashboard.** The admin Overview measures every target from proposal section 7 live: offers per request, time to first offer, conversion, rating, review rate, growth and repeat customers.
- **Content strategy.** Maintenance tips are managed by admins, with a CMS-style editor and published dates.
- **Anonymous usage analytics.** Page views and searches are recorded with no IP address or user id stored, and deleted after 180 days.
- **Support.** Contact form with an admin support inbox, plus FAQ, Safety, Terms and Privacy pages.
- **Privacy rights.** "Download my data" (JSON export) and "Delete account" in Settings.

## Marketplace platform (payments, trust and account security)

Everything below works straight after `npm run dev`, with no outside account.

| Area | What it does | Where |
|---|---|---|
| **Wallet and escrow** | A customer pays the agreed price from an in-app wallet into escrow. The money is released to the provider, less the platform commission, when the customer confirms the job. It is refunded in full if the job is cancelled or the provider withdraws. Cash on completion is the alternative, with the commission charged to the provider wallet. | `server/src/services/payments.js`, `wallet.js`; `components/job/PaymentCard.jsx`, `pages/Wallet.jsx` |
| **Payment gateway** | Top-ups go through a gateway interface. The built-in **sandbox** gateway approves instantly (the token `tok_decline` simulates a refusal), so no real money moves and no card details are collected. A real provider is plugged in with `setGateway()`. | `services/payments.js` |
| **Ledger** | Every rupee is a `Transaction` with a running balance. Debits are one atomic database update, so two payments cannot spend the same money. A test proves every sample wallet equals the sum of its ledger. | `models/Wallet.js` |
| **Provider withdrawals** | Providers withdraw earnings to a bank account, JazzCash or Easypaisa. Only the last four digits stay visible; an admin reveals the full number (audited) and marks it paid or rejects it. | `routes/wallet.js`, `pages/admin/Finance.jsx` |
| **Promo codes, tips, referrals** | Percent or fixed promo codes paid by the platform, tips that go to the provider in full, and a referral bonus for both people after a first completed job. | `routes/adminCommerce.js`, `pages/admin/Platform.jsx` |
| **Invoices and receipts** | A numbered, printable invoice for every job (print to PDF from the browser). | `pages/Invoice.jsx`, `GET /requests/:id/invoice` |
| **Live job tracking** | The provider reports "on my way", "arrived" and "working". Either side can propose a new time, which only applies when the other accepts. A provider can withdraw, which re-opens the request and revives the other offers. | `routes/jobs.js`, `components/job/JobTracker.jsx` |
| **Disputes** | Either side opens a dispute with photos as evidence. Escrow is frozen, both sides and the admin talk in one thread, and the admin decides: full refund, partial refund, release or no action. The money moves with the decision. | `routes/disputes.js`, `pages/Disputes.jsx`, `pages/admin/Disputes.jsx` |
| **Two-sided trust** | Providers rate customers too, customers save favourite providers and invite them to quote, review and chat messages can carry photos, and anyone can block another person (which stops messages, offers and invitations both ways). | `routes/account.js`, `components/ProviderActions.jsx` |
| **Account security** | Two-step verification with any authenticator app (RFC 6238, written with Node's crypto) and single-use recovery codes. A list of signed-in devices with per-device sign-out. Optional "Continue with Google". | `utils/totp.js`, `services/sessions.js`, `services/google.js`, `components/account/AccountCards.jsx` |
| **Notification preferences** | Each person chooses, per topic, what also reaches them by push and by email. | `services/notify.js` |
| **Admin governance** | Finance overview, platform settings (commission, limits, announcement bar), CSV exports, and an audit log of every admin change, kept for a year. | `routes/adminCommerce.js`, `services/audit.js`, `pages/admin/*` |
| **Search as you type** | Every search box suggests while you type: the header shows matching services, providers (or, for providers, open jobs); the provider directory suggests providers; Browse requests suggests jobs and neighbourhoods; the request title offers common jobs for the chosen service. Keyboard and screen-reader friendly (ARIA combobox). | `GET /api/suggest/*`, `server/src/routes/suggest.js`, `client/src/components/ui/Combobox.jsx` |
| **Members-only requests** | Open requests are visible only to signed-in members; guests who open `/requests` are asked to log in first. Exact addresses stay hidden until a provider is hired. | `server/src/routes/requests.js`, `client/src/App.jsx` |

What to try with the sample accounts:

- **Ayesha** (customer): Wallet has a balance and a full history. "Burning smell from bedroom socket" has money in escrow and a provider who marked it done: confirm it to release the payment, then tip and print the receipt. Saved providers and saved addresses are filled in.
- **Tariq** (provider): Wallet shows earnings, service fees and a withdrawal waiting to be paid.
- **Admin**: Finance has one withdrawal to pay; Disputes has one case to decide with escrow frozen; Platform settings changes the commission and the announcement bar; Audit log shows who did what.

**Sign in with Google** needs one value from you: create an OAuth client id of type "Web application" in the Google Cloud console, add your site address under "Authorised JavaScript origins", and set `GOOGLE_CLIENT_ID` in `server/.env`. The button appears on the login and sign-up pages once it is set.

## APIs and integrations

LocalFix is built on a documented REST API and on third-party services. The open ones need no account, so everything works straight after `npm run dev`; the services that need keys switch on when their environment variables are set (see `server/.env.example`), and each has a working fallback without them.

| Service | What LocalFix uses it for | Where |
|---|---|---|
| **Photon** (Komoot, OpenStreetMap data) | Address search as you type in "Post a request" | `server/src/integrations/geocoding.js`, `AddressSearch.jsx` |
| **Nominatim** (OpenStreetMap) | "Use my location": GPS position to street address, city and area | `integrations/geocoding.js`, `PostRequest.jsx` |
| **OSRM** | Driving distance, travel time and the route line a provider sees for a job | `integrations/routing.js`, `TravelCard.jsx` |
| **Open-Meteo** | 7-day forecast at the job, with a warning when weather may delay outdoor work | `integrations/weather.js`, `Weather.jsx` |
| **Claude API** (optional, needs `ANTHROPIC_API_KEY`) | Request assistant: a rough description becomes a category, title, urgency and the questions providers will ask. Without a key a built-in rule engine gives the same kind of answer. | `services/assistant.js`, `AssistantPanel.jsx` |
| **Web Push** (VAPID) | Notifications for offers and messages when LocalFix is closed | `services/push.js`, `client/public/sw.js` |
| **Google Maps Places** (optional, `GOOGLE_MAPS_API_KEY`) | Better address search; Photon and Nominatim remain the fallback | `integrations/geocoding.js` |
| **Stripe Checkout** (optional, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) | Real card top-ups on Stripe's hosted page; signed webhook `POST /webhooks/stripe` credits the wallet exactly once | `integrations/stripe.js`, `routes/webhooks.js`, `TopUpModal.jsx` |
| **Twilio Verify** (optional, `TWILIO_*`) | SMS one-time codes to verify mobile numbers; a "Phone verified" badge on provider profiles | `integrations/twilio.js`, `PhoneVerification.jsx` |
| **Sentry** (optional, `SENTRY_DSN`) | Error tracking for server errors, with personal data scrubbed | `utils/sentry.js` |

How they are built:

- **Proxied by the server.** The browser never calls a third party, so the Content-Security-Policy stays closed and one cache serves every user.
- **One resilient client** (`integrations/upstream.js`) gives each service a timeout, one retry with backoff, a TTL and LRU cache with stale-if-error, a circuit breaker, a rate-limit throttle (Nominatim allows 1 request per second) and metrics.
- **A failure is a fallback.** If OSRM is down, the provider still gets a straight-line estimate marked as an estimate. If the forecast is down, the weather card is simply not shown.
- **Private by design.** Weather lookups use coordinates rounded to about 1 km. A provider who is not hired is routed to the public area circle, never to the house. Push endpoints are restricted to real browser push services to block server-side request forgery.
- **Observable.** Admin > Integrations shows calls, cache hit rate, latency and breaker state for each service. `/api/health` reports the database and every breaker.

Other platform features:

- **Interactive API reference** at `/api/docs` (self-hosted Swagger UI) and the OpenAPI 3.1 document at `/api/openapi.json`. A test walks the real Express routers and fails if a route is missing from the document or documented but absent.
- **Versioned API**: `/api/v1` (with `/api` as an alias), and an `X-Request-Id` on every response.
- **Price guide** from the marketplace's own data (`GET /api/insights/price`): the middle range of accepted offers per category, shown when a customer sets a budget and when a provider prices an offer.
- **Add to calendar**: a booked job downloads as an iCalendar file (`GET /api/requests/:id/calendar.ics`).
- **Installable, offline-capable app (PWA)**: a service worker caches the app shell and pages you have opened, and an offline banner appears when the connection drops.
- **Browser APIs**: Service Worker, Cache, Push, Notifications, Geolocation, Web Speech (dictate a problem), Web Share, Clipboard.
- The public page `/developers` summarises all of this for visitors.

### Non-functional requirements

| NFR | How it is met |
|---|---|
| Performance (< 3 s) | Route-level code splitting. Maps and socket.io load only when needed. WebP images with sizes and lazy loading. Preloaded hero image. Measured LCP is about 1.0 s locally. |
| Usability | Mobile-first, with a bottom tab bar putting the main action in the thumb zone. Posting takes 3 steps. Every list has loading, empty and error states. Dark mode follows the device. |
| Security | bcrypt password hashes, httpOnly SameSite session cookie, session revocation (token version), RBAC on every route, Zod validation, NoSQL-injection stripping, CSRF header check, Helmet with a strict CSP, rate limiting. Uploads are re-encoded with sharp, which strips EXIF/GPS. CNIC documents are stored outside the public folder. |
| Privacy | The exact address, full name and phone are visible only to the hired provider, the customer and admins. Everyone else sees the area and a pin rounded to about 1 km. |
| Reliability | Liveness `/api/health` and readiness `/api/ready` probes, graceful shutdown that drains in-flight requests, fatal-error handlers, idempotent payment webhooks. The seed never runs on a non-empty database. |
| Observability | JSON logs with a request id on every line (pino), Prometheus metrics at `/metrics`, optional Sentry. |
| Maintainability | Modular routes, models and services. Typed validation schemas. This README. Tests. |
| Accessibility | WCAG 2.1 AA: labelled inputs, visible focus, skip link, focus-trapped dialogs, aria-live status updates, 44px touch targets, `prefers-reduced-motion` respected, status never shown by colour alone. |

## How it maps to the course outline

| Week | Topic | In LocalFix |
|---|---|---|
| 1-4 | HTML, CSS, layouts | Semantic HTML, responsive CSS Grid and Flexbox layouts, Tailwind CSS v4 with design tokens and dark mode |
| 5-7 | JavaScript, DOM, events, advanced JS | Async/await, closures, modules, custom hooks, event handling, a typo-tolerant search (Damerau-Levenshtein) |
| 8 | Client-side storage and Fetch API | `client/src/lib/api.js` wraps `fetch`. `client/src/lib/storage.js` uses localStorage for the theme, the request draft and recent searches. |
| 10 | Node.js | `server/src`: ES modules, file system, streams for uploads, process lifecycle |
| 11 | Express | REST API with routers, middleware chain and centralised error handling |
| 12 | MongoDB | Mongoose models, indexes (including 2dsphere geo queries), aggregation pipelines |
| 13 | Authentication and security | JWT in httpOnly cookies, bcrypt, RBAC, CSRF, CSP, rate limits, input validation |
| 14-15 | React basics and advanced React | React 19, React Router, Context, custom hooks, lazy loading, Suspense |
| 16 | Full MERN integration | One Express server serves the API, Socket.IO and the React build |
| 17 | Website project | This repository |

---

## Project structure

```
localfix/
├── package.json            root scripts (dev, build, start, seed, test)
├── render.yaml             one-click deployment on Render
├── server/                 Node + Express + MongoDB + Socket.IO
│   ├── src/
│   │   ├── index.js        boot: database, auto-seed, HTTP + sockets
│   │   ├── app.js          Express app: security, static files, API, SPA fallback
│   │   ├── config/         env, database (Atlas or embedded), launch cities and areas
│   │   ├── models/         User, Category, ServiceRequest, Offer, Conversation, Message,
│   │   │                   Review, Notification, Report, Tip, ContactMessage, AnalyticsEvent
│   │   ├── routes/         auth, users, requests, offers, providers, conversations,
│   │   │                   notifications, reports, dashboard, admin, public,
│   │   │                   geo, assistant, insights, push, integrations, docs
│   │   ├── integrations/   resilient client + Photon, Nominatim, OSRM, Open-Meteo
│   │   ├── docs/           OpenAPI 3.1 document
│   │   ├── middleware/     auth (RBAC), validation, uploads, security, errors
│   │   ├── services/       notifications, marketplace rules (counters, ratings, chat notes)
│   │   ├── socket/         Socket.IO auth, rooms, typing, presence
│   │   ├── seed/           sample data generator
│   │   └── utils/          serializers (privacy rules), tokens, mailer, helpers
│   ├── seed-assets/        sample photos (CC licensed, see CREDITS.md)
│   ├── seed-private/       fake sample ID document (never served publicly)
│   └── tests/              api, platform and upstream test files
└── client/                 React 19 + Vite + Tailwind CSS v4
    └── src/
        ├── pages/          Home, auth, PostRequest, BrowseRequests, RequestDetails, Providers,
        │                   ProviderProfile, Messages, Notifications, Settings,
        │                   customer/*, provider/*, admin/*, help/*
        ├── components/     layout (header, tab bar, footer), ui kit, cards, maps, chat pieces
        ├── context/        Auth, Realtime (Socket.IO), Theme, Toasts, App data
        └── lib/            fetch wrapper, storage, formatters, hooks, fuzzy search
```

## Data model

- **User** stores customers, providers and admins. Each has a role and a status. Providers have an embedded `provider` profile: categories, areas, certifications, gallery, weekly availability, verification, and the rating and jobs counters.
- **ServiceRequest** belongs to a customer and a category. It holds the location (area plus a private address and a GeoJSON point), images, budget, urgency, and a status of `open`, `assigned`, `completed` or `cancelled`.
- **Offer** links a request and a provider: price, ETA, details, warranty, materials, a status of `pending`, `accepted`, `rejected` or `withdrawn`, and the price history. There is one offer per provider per request (unique index).
- **Wallet** and **Transaction** are the ledger: one wallet per user and one transaction per movement of money. **Payment** is the escrow or cash record of a hired job, **Payout** a provider withdrawal, **Promo** a discount code.
- **Dispute** is a formal complaint about a hired job with its evidence, its thread and the admin's decision. **Session** is one signed-in device. **AuditLog** records admin actions.
- **Conversation** is one per request and provider pair, with unread counters. **Message** belongs to a conversation, and system messages record offer changes.
- **Review** is one per completed request. It has a rating, a comment, an optional provider reply and a moderation flag.
- **Notification**, **Report**, **Tip**, **ContactMessage** and **AnalyticsEvent** are the supporting collections. Analytics events expire automatically through a TTL index.

## API overview

The full, always-current reference is at `/api/docs`. All endpoints are under `/api/v1` (alias `/api`). JSON is used in and out, and photos use multipart. Every state-changing call needs the `X-Requested-With` header.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/register`, `/login`, `/logout`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`; `GET /auth/me`; `PATCH /auth/password` |
| Account | `PATCH /users/me`, `POST /users/me/avatar`, `GET /users/me/export`, `DELETE /users/me` |
| Requests | `GET /requests` (filters, geo radius, sort), `GET /requests/mine`, `GET/PATCH /requests/:id`, `POST /requests`, `POST /requests/:id/cancel`, `/mark-done`, `/complete`, `/review` |
| Offers | `GET/POST /requests/:id/offers`, `GET /offers/mine`, `PATCH /offers/:id`, `POST /offers/:id/withdraw`, `POST /offers/:id/accept` |
| Providers | `GET /providers`, `GET /providers/:id`, `GET /providers/:id/reviews`, `PATCH /providers/me`, `PUT /providers/me/availability`, `POST/DELETE /providers/me/gallery`, `POST /providers/me/verification`, `POST /reviews/:id/reply` |
| Chat | `GET/POST /conversations`, `GET /conversations/:id`, `GET/POST /conversations/:id/messages`, `POST /conversations/:id/read` |
| Search | `GET /suggest/providers`, `/suggest/requests` (members), `/suggest/titles` |
| Platform | `GET /geo/search`, `/geo/reverse`, `/geo/weather`; `GET /requests/:id/weather`, `/route`, `/calendar.ics`; `POST /assistant/describe`; `GET /insights/price`; `GET /push/public-key`, `GET/POST/DELETE /push/subscriptions`, `POST /push/test`; `GET /admin/integrations`; `GET /openapi.json`, `/docs` |
| Other | `GET /notifications`, `POST /notifications/read-all`, `POST /reports`, `GET /dashboard/customer`, `GET /dashboard/provider`, `GET /categories`, `GET /meta`, `GET /stats/public`, `GET /tips`, `GET /tips/:slug`, `POST /contact`, `POST /analytics/events`, `GET /health` |
| Admin | `GET /admin/stats`, users, verifications (+ document), reports, requests (remove/restore), reviews (hide), messages (delete), categories CRUD, tips CRUD, inbox |
| Money | `GET /wallet`, `/wallet/transactions`; `POST /wallet/topup`, `/wallet/promo/check`; `GET/POST /wallet/payouts`; `GET/POST /requests/:id/payment`; `POST /requests/:id/tip`; `GET /requests/:id/invoice` |
| Hired jobs | `POST /requests/:id/progress`, `/reschedule`, `/reschedule/respond`, `/provider-cancel`, `/invite`, `/rate-customer`, `/dispute`; `GET /disputes`, `GET /disputes/:id`, `POST /disputes/:id/comments` |
| Security and lists | `POST /auth/google`, `/auth/2fa/setup`, `/enable`, `/disable`, `/verify`; `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `POST /auth/sessions/revoke-others`; `/users/me/favorites`, `/blocked`, `/addresses`, `/preferences` |
| Admin finance | `GET /admin/finance`, `/transactions`, `/payouts`, `/disputes`, `/promos`, `/settings`, `/audit`, `/export/:kind`; `PATCH /admin/payouts/:id`; `POST /admin/disputes/:id/resolve`, `/admin/wallets/:userId/adjust` |

Socket.IO events pushed to clients: `notification:new`, `message:new`, `message:removed`, `typing`, `conversation:read`, `offer:new`, `request:new`, `request:updated`, `account:updated`.

---

## Deployment

LocalFix is a single Node service.

1. **Database.** Create a free **MongoDB Atlas** cluster. Add a database user, allow access from anywhere (`0.0.0.0/0`), and copy the connection string.
2. **Render.** Push this folder to GitHub. Then on [render.com](https://render.com) choose **New → Blueprint** and select the repo. `render.yaml` configures everything.
3. **Environment.** When asked, set:
   - `MONGO_URI` to your Atlas string;
   - `APP_URL` to your site URL, for example `https://localfix.onrender.com`.
   `JWT_SECRET` is generated for you. The empty database is seeded with the sample data on first start.
4. **Optional: real emails.** Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`. Without SMTP, email verification is switched off in production, and emails are written to the server log.

5. **Optional: AI assistant.** Set `ANTHROPIC_API_KEY` to have the request assistant use the Claude API. Web Push needs HTTPS, which Render provides.

**Docker.** `docker compose up --build` starts MongoDB and the app on http://localhost:5000 (see `Dockerfile` and `docker-compose.yml`).

**CI.** `.github/workflows/ci.yml` runs the tests and builds the client on every push and pull request.

Any other Node host (Railway, a VPS with PM2, and so on) works with the same steps:

```bash
npm install && npm run build
NODE_ENV=production MONGO_URI=... JWT_SECRET=... APP_URL=... npm start
```

Uploaded photos are saved to `UPLOAD_DIR`. Use a persistent disk on the host; `render.yaml` mounts one at `/var/data`. The sample photos ship inside the repo, so they work on any host.

All settings are documented in `server/.env.example`.

## Testing

| Command | What it runs |
|---|---|
| `npm run lint` / `npm run format:check` | ESLint (React, hooks, jsx-a11y) and Prettier over client, server and tests |
| `npm test` | 91 API tests against an in-memory MongoDB |
| `npm run test:unit` | 33 Vitest + Testing Library tests for the client |
| `npm run test:e2e` | 21 Playwright tests against a real server on a throwaway database (build the client first) |
| `npm run test:all` | Everything above, in CI order |

- `npm test` runs 91 tests against a fresh in-memory MongoDB with the real seed data. Third-party APIs are replaced by a fake network, so the suite never touches the internet. They cover:
  - privacy of addresses;
  - CSRF and NoSQL-injection protection;
  - RBAC;
  - the full post → bid → chat → negotiate → accept → complete → review flow;
  - withdraw and resubmit;
  - reports and moderation;
  - suspension ending sessions;
  - password reset;
  - account deletion;
  - the third-party client: caching, retry, timeout, stale-if-error and the circuit breaker;
  - geocoding, weather advice and routing, including the route privacy rule and the offline fallback;
  - the request assistant: rule engine, Claude answer, and fallback on refusal or error;
  - Web Push: the request-forgery guard, delivery to offline users and pruning of dead subscriptions;
  - calendar export, price insights, `/api/v1`, request ids and the OpenAPI contract;
  - money: every sample wallet adds up to its ledger, top-ups and declined charges, escrow hold and release, promo codes, tips, cash commission, refunds on cancel, a provider withdrawing from a job;
  - disputes: escrow is frozen, evidence is private, an admin splits the money, the decision is audited;
  - withdrawals: request, reject (money returns) and pay;
  - security: RFC 6238 codes, two-step login with single-use recovery codes, per-device sign-out, Google sign-in;
  - saved providers and addresses, blocking in both directions, invitations to quote, notification preferences;
  - photos in chat and reviews, admin finance, platform settings, promo codes, CSV exports and the audit log;
  - observability: liveness and readiness probes, metrics format and token protection, request ids;
  - Stripe Checkout: session creation, forged webhook rejection, exactly-once crediting across webhook retries and the return path, session ownership;
  - SMS verification: E.164 normalisation, wrong and right codes, one verified owner per number, no code echo when Twilio is configured.
- `npm run test:e2e` drives the real UI with Playwright: a customer posts a job, a provider bids from a second browser, the customer hires and pays into escrow, the provider works through the job and the customer releases the payment (then checked through the API); plus login, role access, the anti-CSRF header, login-only requests with browse and filter, search suggestions, phone verification and wallet top-up, on desktop and a phone viewport.
- README screenshots are regenerated with `node e2e/screenshots.mjs` against a running test server.

## Credits

The sample photos are Creative Commons or CC0 images from Flickr, rawpixel and StockSnap, found through Openverse. Portraits come from randomuser.me. Full attribution is in `server/seed-assets/CREDITS.md`. The map, address search (Photon, Nominatim) and routing (OSRM) use data © OpenStreetMap contributors. Weather data by Open-Meteo.com (CC BY 4.0). Icons are by Phosphor Icons.
