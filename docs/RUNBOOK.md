# LocalFix runbook

How to run, check and repair the LocalFix service. For the design behind it see [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Configuration

All settings are environment variables read by `server/src/config/env.js`. Copy `server/.env.example` to `server/.env` for local overrides. Everything is optional in development; production needs at least `JWT_SECRET` and `MONGO_URI`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` enables secure cookies, HSTS and stricter defaults; `test` silences logs and outbound calls |
| `PORT` | `5000` | HTTP port for the API, sockets and (in production) the web app |
| `APP_URL` | `http://localhost:5173` in development | Public URL used in email links |
| `MONGO_URI` | empty | MongoDB connection string. Empty starts the embedded MongoDB (development only) |
| `DB_NAME` | `localfix` | Database name |
| `LOCAL_DB_PORT`, `LOCAL_DB_PATH` | `27031`, `server/.data/db` | Port and data folder of the embedded MongoDB |
| `JWT_SECRET` | development value | Session signing key. **Required in production**; the server refuses to start with the development value |
| `SESSION_HOURS` | `12` | Session cookie lifetime (sliding) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | empty, `587` | Outgoing email. Without SMTP, emails are printed to the log |
| `REQUIRE_EMAIL_VERIFICATION` | on in development, on in production only with SMTP | Block posting and quoting until the email is verified |
| `AUTO_SEED` | `true` | Load demo data when the database has no users |
| `UPLOAD_DIR`, `PRIVATE_UPLOAD_DIR` | `uploads`, `uploads-private` | Public images and private documents. Use a persistent volume in production |
| `EXTERNAL_APIS` | `true` (`false` in tests) | Master switch for every outbound third-party call |
| `PHOTON_URL`, `NOMINATIM_URL`, `OSRM_URL`, `OPEN_METEO_URL` | public instances | Point at self-hosted instances if needed |
| `OUTBOUND_USER_AGENT` | `LocalFix/2.0 (...)` | Identifies the app to OpenStreetMap services |
| `GOOGLE_MAPS_API_KEY` | empty | Google Places for address search and reverse geocoding; OpenStreetMap stays the fallback |
| `ANTHROPIC_API_KEY`, `AI_MODEL` | empty, `claude-opus-5-5` | Claude-powered request assistant; a rule engine answers without a key |
| `GOOGLE_CLIENT_ID` | empty | Enables "Continue with Google" |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | generated and stored in the database | Web Push identity |
| `LOG_LEVEL` | `info` in production, `debug` in development | pino level: `fatal`, `error`, `warn`, `info`, `debug`, `trace`, `silent` |
| `METRICS_TOKEN` | empty | When set, `GET /metrics` requires `Authorization: Bearer <token>`. **Set it in production** |
| `SENTRY_DSN`, `SENTRY_TRACES_SAMPLE_RATE` | empty, `0` | Error reporting and optional tracing |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | empty | Card top-ups through Stripe Checkout; webhook endpoint `<APP_URL>/webhooks/stripe` (event `checkout.session.completed`). Locally: `stripe listen --forward-to localhost:5000/webhooks/stripe` |
| `PAYFAST_MERCHANT_ID`, `PAYFAST_SECURED_KEY`, `PAYFAST_MERCHANT_NAME`, `PAYFAST_BASE_URL` | empty / LocalFix / UAT | PayFast Pakistan hosted checkout for top-ups (card, JazzCash, Easypaisa, bank). Return URL `<APP_URL>/payments/payfast/return`, IPN `<APP_URL>/webhooks/payfast`. Live base `https://ipg1.apps.net.pk` |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` | empty | SMS phone verification through Twilio Verify; without them development codes are shown (never in production) |
| `RATE_LIMITS` | `true` (`false` in tests) | Per-IP rate limits; turn off only for local benchmarks |

The commission percentage, announcement banner and similar business settings are not environment variables; admins change them at runtime in Admin > Platform settings.

## 2. Starting, seeding and resetting

| Task | Command (from the project root) |
| --- | --- |
| Install | `npm install && npm run install:all` |
| Development (API on 5000, Vite on 5173) | `npm run dev` |
| Production build and start | `npm run build`, then `npm start` |
| Docker | `docker compose up --build`, then open `http://localhost:5000` |
| Reload demo data | `npm run seed` (wipes the database it is connected to) |
| Tests | `npm test` (API), plus the client and end-to-end suites described in the README |

Never run `npm run seed` against production: it deletes all data. Auto-seeding only ever runs on an empty users collection.

To reset the embedded development database completely, stop the server and delete `server/.data/db`; it is recreated and seeded on the next start. Demo logins: `ayesha@localfix.test`, `tariq@localfix.test`, `moin@localfix.test`, `samina@localfix.test` with `Demo@1234`, and `admin@localfix.test` with `Admin@1234`.

## 3. Health checks

| Endpoint | Meaning | Use for |
| --- | --- | --- |
| `GET /api/health` | Always 200 while the process answers. Body: version, uptime, database state, and the circuit-breaker state of each integration (`closed`, `open`, `half-open`, `disabled`) | Liveness: restart the container only if this fails |
| `GET /api/ready` | 200 when MongoDB is connected, otherwise 503 `{ "ready": false, "database": "disconnected" }` | Readiness: route traffic only to ready instances |
| `GET /metrics` | Prometheus metrics | Scraping and alerting |

The Docker `HEALTHCHECK` and the Render blueprint call `/api/health`. Admin > Integrations shows the same integration data with counters (calls, cache hits, stale answers, failures, last error).

## 4. Logs

Logs are JSON lines on stdout (pino). Each request produces one line with `reqId`, method, route, status and duration; any other line written while handling it carries the same `reqId`. Authorization headers, cookies and password fields are replaced with `[redacted]`.

To trace a user's problem, ask for the request id: it is in the `X-Request-Id` response header and in the body of any 5xx error (`error.requestId`). Then filter, for example:

```bash
# Docker
docker compose logs app | grep '"reqId":"<id>"'
# Locally, with readable output
npm start | npx pino-pretty
```

Set `LOG_LEVEL=debug` temporarily for more detail. With `SENTRY_DSN` set, the same request id is attached to the Sentry event.

## 5. Metrics and alerts

Metric names come from `server/src/utils/metrics.js`. Default Node.js metrics carry the `localfix_` prefix.

| Signal | Query (PromQL) | Suggested alert |
| --- | --- | --- |
| Error rate | `sum(rate(localfix_http_request_duration_seconds_count{status_code=~"5.."}[5m])) / sum(rate(localfix_http_request_duration_seconds_count[5m]))` | above 2% for 5 minutes |
| Latency | `histogram_quantile(0.95, sum by (le) (rate(localfix_http_request_duration_seconds_bucket{route!~"static\|unmatched"}[5m])))` | p95 above 1 s for 10 minutes |
| Readiness | probe on `/api/ready` | failing for 2 minutes |
| Event-loop lag | `localfix_nodejs_eventloop_lag_p99_seconds` | above 0.2 s for 5 minutes |
| Memory | `localfix_process_resident_memory_bytes` | above 80% of the container limit |
| Marketplace activity | `increase(localfix_requests_created_total[6h])`, `increase(localfix_offers_created_total[6h])` | zero during daytime hours (something upstream of the API is broken) |
| Money flow | `increase(localfix_payments_total{event="held"}[1d])` against `{event="released"}` and `{event="refunded"}` | holds growing for days without releases |
| Realtime | `localfix_socket_connections` | sudden drop to zero while HTTP traffic continues |

## 6. Common incidents

### MongoDB unavailable

Symptoms: `/api/ready` returns 503, `/api/health` shows `"database": "disconnected"` or `"connecting"`, API calls fail with 500.

1. Check the database: Atlas status page and cluster metrics, or `docker compose ps mongo`.
2. Check `MONGO_URI` and network access (Atlas IP access list).
3. The driver reconnects automatically; once `/api/ready` returns 200 the instance takes traffic again. Restart the app only if it stays unready after the database is healthy.

### A third-party API is down

Symptoms: address search, travel time or weather missing or slow; an integration shows `open` in `/api/health`.

This is expected to be harmless: the circuit breaker skips the upstream for 30 seconds at a time, cached answers up to 24 hours old are served, and Google falls back to OpenStreetMap. If an outage is prolonged, either wait, point the `*_URL` setting at another instance, or set `EXTERNAL_APIS=false` to stop outbound calls entirely. Check the last error in Admin > Integrations; `403` or `REQUEST_DENIED` from Google usually means billing or API enablement on the key.

### Payment gateway failures

Stripe card top-ups: if a customer paid but the wallet did not move, check the logs for `stripe webhook` lines with their `eventId`, confirm the webhook endpoint and secret in the Stripe dashboard, and resend the event from the dashboard. Resending is safe: the `ProcessedEvent` key makes crediting idempotent. The customer can also reload `/wallet?topup=success&session_id=<id>`, which re-reads the session from Stripe.

PayFast top-ups: each attempt is a `PayfastOrder` (basket id `LF...`). If a customer paid but the wallet did not move, find the basket in the logs (`payfast` module), check its status, and ask PayFast to resend the IPN; crediting is idempotent (`payfast:<basketId>`). A `bad validation hash` warning means the merchant id or secured key does not match the PayFast account.

Top-ups that fail return 402 with the gateway's message and change nothing (the wallet is credited only after a successful charge). With the sandbox gateway the only decline is the test token `tok_decline`. If a real gateway is configured and many top-ups fail, check the provider's status page and credentials. A charge that succeeded at the gateway but was not credited would appear as a gateway reference with no matching `topup` transaction; credit it with an admin wallet adjustment (`POST /api/v1/admin/wallets/:userId/adjust`, recorded as an `adjustment` transaction and in the audit log) and put the gateway reference in the note.

### Escrow that looks stuck

Money held in escrow is released only when the customer confirms completion, and stays frozen while a dispute is open. To list held payments older than seven days:

```js
// mongosh
db.payments.aggregate([
  { $match: { status: 'held', heldAt: { $lt: new Date(Date.now() - 7 * 864e5) } } },
  { $lookup: { from: 'servicerequests', localField: 'request', foreignField: '_id', as: 'r' } },
  { $project: { invoiceNo: 1, amount: 1, disputed: 1, heldAt: 1, 'r.status': 1, 'r.title': 1 } },
]);
```

- `disputed: true`: resolve the dispute in Admin > Disputes; the money moves as part of the decision.
- Request `assigned`: the job is still in progress; contact the customer to confirm completion, or open a dispute on their behalf.
- Request `completed` or `cancelled` with status still `held`: this indicates a failed settlement. Do not edit balances directly. Use the dispute resolution flow (release or refund) so the ledger and payment stay consistent, and report it as a bug with the request id.

Never change `wallets.balance` by hand: every change must have a matching `transactions` document, or the ledger invariant breaks.

### Withdrawals waiting

Pending withdrawals are listed in Admin > Finance. Paying one records the bank or wallet reference; rejecting one returns the amount to the provider's wallet automatically.

### Account access problems

- Locked out by rate limiting: sign-in endpoints allow 20 attempts per 15 minutes per IP; the user only needs to wait.
- Forgot password: the reset email link (or the on-screen link in development) signs out all other devices.
- Lost authenticator: the user signs in with one of their ten recovery codes, then turns 2FA off and on again in Settings. If the recovery codes are lost too, an operator must verify the person's identity out of band and then clear 2FA directly in the database, which also signs out every device:

```js
// mongosh, after verifying identity
db.users.updateOne(
  { email: 'person@example.com' },
  { $set: { 'twoFactor.enabled': false }, $unset: { 'twoFactor.secret': '', 'twoFactor.backupCodes': '' }, $inc: { tokenVersion: 1 } }
);
```

Record the action and the reason; it bypasses the in-app audit log.

- Suspended account: an admin re-activates it in Admin > Users.

## 7. Backup and restore

Production data lives in MongoDB and on the upload volume; both need backups.

- MongoDB Atlas: enable continuous cloud backup (or scheduled snapshots on the free tier's limits) and test a restore into a separate cluster.
- Self-managed MongoDB or Docker:

```bash
# backup
mongodump --uri "$MONGO_URI" --db localfix --gzip --archive=localfix-$(date +%F).archive.gz
# restore into a fresh database
mongorestore --uri "$MONGO_URI" --gzip --archive=localfix-2026-11-29.archive.gz --nsFrom 'localfix.*' --nsTo 'localfix_restore.*'
```

- Uploads: copy `UPLOAD_DIR` and `PRIVATE_UPLOAD_DIR` (Render disk at `/var/data`, Docker volume `uploads`). Private uploads hold identity documents; store their backups encrypted and with restricted access.
- After a restore, start the app with `AUTO_SEED=false` so an accidentally empty restore is not filled with demo data, then check `/api/ready`, sign in as an admin and compare the Finance totals with the pre-incident figures.
