# Security audit: LocalFix, 8 December 2026

**Scope:** the full application in this repository: Express 5 API (`server/src`: every router in `routes/index.js`, middleware, services, integrations, Socket.IO, seed), the React client (`client/src`, built bundle), configuration (`render.yaml`, `Dockerfile`, `.env.example`, `.gitignore`), git history, and dependencies (`npm audit`). Exploits were replayed against the real app with an in-memory MongoDB, never against a live deployment.

**Not covered:** any live deployment (Render, MongoDB Atlas network rules, backups), DNS and email (SPF/DKIM/DMARC), third-party dashboards (Stripe, Google Cloud, Azure, Twilio, PayFast), the security of the developer machines and GitHub account, and penetration testing of a running production stack. No audit finds every vulnerability. This one covered the code paths listed above in depth, checked against the 14 classic web-app holes, the extended list (E1–E20) and the ~260-item threat catalog.

## Owner actions required (do these now)

No secret was found in git history or in the client bundle, so **no key needs rotating**. `server/.env` (Stripe test key, Google Maps key, Gmail SMTP password) is git-ignored and was never committed.

- [ ] **Any deployment that already exists: change the admin password now.** The seed only runs on an empty database, so a deployment seeded before this fix still has `admin@localfix.test` / `Admin@1234`, which is printed in the README. Sign in as admin and change it in Settings, or reseed. New deployments get `SEED_ADMIN_PASSWORD` (Render generates it; read it under Environment).
- [ ] **Decide on `SANDBOX_PAYMENTS` for the Render demo.** Instant sandbox top-ups are now off in production. If the public demo should keep fake top-ups, set `SANDBOX_PAYMENTS=true` there, and never pay out real money from that deployment.
- [ ] **Set `APP_URL`** on every production deployment (render.yaml marks it `sync: false`). Without it, links in reset and verification emails are built from the `Host` header.
- [ ] **Google Cloud: restrict the Maps API key** to the Places API (and Geocoding, if used), and set a daily quota or budget alert. `/api/geo/search` is public by design and proxies to this key (60 lookups per minute per IP).
- [ ] **Turn on spend caps or alerts** for Azure OpenAI and the Anthropic API before adding those keys in production.
- [ ] **Turn on two-step verification for every admin account** (Settings → Two-step verification). The app supports it but does not force it on admins.
- [ ] **MongoDB Atlas:** restrict Network Access to the Render egress IPs, use a dedicated database user with readWrite on the `localfix` database only, and turn on backups.
- [ ] **Before turning PayFast on:** confirm the IPN `validation_hash` formula with PayFast's merchant documentation. The current formula came from community code (`integrations/payfast.js`). If PayFast offers a transaction-status API, check the status server-side as well.
- [ ] **Commit the changes** listed below. They are uncommitted in the working tree, together with the 7 Dec changes that were already there.

## Findings

| # | Severity | Issue | Location | Status |
|---|----------|-------|----------|--------|
| 1 | Critical | 2FA bypass: the password-step ticket was accepted as a session token | `server/src/utils/tokens.js:19`, `middleware/auth.js`, `socket/index.js` | FIXED, verified (ticket now 401 as bearer/cookie/socket) |
| 2 | Critical | Escrow paid out twice: complete + cancel together (or a double complete) both moved the same escrow | `server/src/services/payments.js:248,310`, `routes/requests.js:398,453`, `routes/jobs.js:249` | FIXED, verified (one wins, the other gets 409, money moved once) |
| 3 | Critical | Sandbox gateway minted wallet money in production (any method except Stripe card); providers can withdraw it | `server/src/routes/wallet.js:115`, `config/env.js:109` | FIXED, verified (403 when `SANDBOX_PAYMENTS` is off, the production default) |
| 4 | Critical | Production auto-seed created the admin with the password published in the README | `server/src/seed/seed.js:53`, `render.yaml` | FIXED in code; NEEDS OWNER ACTION for existing deployments |
| 5 | High | Paying from the wallet twice at once debited the customer twice for one escrow | `server/src/services/payments.js:170` | FIXED, verified (one 201, balance debited once) |
| 6 | High | Pre-account takeover: Google sign-in linked to an unverified sign-up and kept its password | `server/src/routes/auth.js:294` | FIXED, verified (planted password stops working) |
| 7 | Medium | Promo usage limit and once-per-customer rule could be overrun by parallel payments | `server/src/services/payments.js:193` | FIXED, verified (limit 1 → used exactly once) |
| 8 | Medium | Password reset and Google sign-in opened a session without the 2FA code | `server/src/routes/auth.js:216,294` | FIXED, verified |
| 9 | Medium | No per-account brute-force limit on login or 2FA codes (per-IP only, defeated by many IPs) | `server/src/middleware/security.js:51,67` | FIXED, verified (429 after 10 failed logins / 5 wrong codes per account) |
| 10 | Medium | Anonymous callers could spend the paid AI models (Azure OpenAI / Claude) | `server/src/routes/assistant.js:39`, `services/assistant.js:494` | FIXED, verified (guests get the free rule engine) |
| 11 | Medium | A double tip charged the customer twice | `server/src/services/payments.js:347` | FIXED, verified |
| 12 | Medium | `/metrics` open in production when `METRICS_TOKEN` is unset (render.yaml did not set it) | `server/src/utils/metrics.js:90`, `render.yaml` | FIXED, verified (404 in production without a token; token now generated) |
| 13 | Medium | Vulnerable dependencies: 8 high (body-parser, engine.io/ws, mongoose, multer, follow-redirects…) | `server/package-lock.json`, `client/package-lock.json` | FIXED for 7 of 8 (semver-compatible); zod remains, see below |
| 14 | Low | JWT algorithm not pinned on verify | `server/src/utils/tokens.js` | FIXED (`HS256` pinned) |
| 15 | Low | Google token with no `email_verified` claim was treated as verified | `server/src/services/google.js:57` | FIXED, verified |
| 16 | Low | Public geocoding proxy spends the Google Maps key | `server/src/routes/geo.js` | NEEDS OWNER ACTION (key restriction + quota); rate-limited and cached already |
| 17 | Low | Reset/verify links use the `Host` header when `APP_URL` is unset in production | `server/src/routes/auth.js` (`appUrl`) | NEEDS OWNER ACTION (set `APP_URL`) |
| 18 | Low | zod 3 memory-exhaustion advisory (GHSA-mrhx-c7xc-m3w5); fix is zod 4 (breaking) | `server/package.json` | ACCEPTED RISK for now: bodies are capped at 200 KB (4 MB for the assistant) and every array schema has `.max()`. Plan the zod 4 migration. |

## Details

### 1. Two-step verification bypass
Attack: someone who knows (or phished) only the password logs in, receives the 5-minute 2FA ticket, and sends it as `Authorization: Bearer <ticket>`. The ticket was a JWT signed with the same secret as sessions; `verifySession()` accepted any such token with a `sub`, and since the ticket had no `sid` the device-session check was skipped. Result: a full session without the authenticator code.
Fix: `verifySession()` now refuses tokens that carry a `purpose` (or a non-session `typ`) and pins `HS256`; session tokens are tagged `typ: 'session'`. Tickets are made and checked only by `signTwoFactorTicket()` / `verifyTwoFactorTicket()`. HTTP, cookie and Socket.IO paths all use `verifySession()`. Existing session cookies keep working.
Verified: `tests/security.test.js` "the 2FA ticket from step one is not a session token": 200 before the fix, 401 after; the real code step still returns 200.

### 2. Escrow released and refunded for the same job
Attack: the customer controls both `POST /requests/:id/complete` and `POST /requests/:id/cancel`. Both handlers checked `status === 'assigned'` on a document read into memory, then `settleOnCompletion` paid the provider from escrow while `refundOnCancel` returned the same escrow to the customer. With a second (provider) account, that doubles the money. Three parallel completes paid the provider three times (reproduced: +8,100 for a 2,700 release).
Fix: every money movement on a payment now starts with an atomic claim (`claimPayment()`: `findOneAndUpdate({ _id, status: from })`), so only one caller can move a payment out of `held` / `cash_due` / `released`. This covers release, refund, cash settlement and dispute decisions. On top of that, request transitions in complete, cancel and provider-withdraw are claimed atomically (`claimRequestStatus()`), so the losing request gets a 409 instead of half-running.
Verified: "complete and cancel fired together…" (before: provider +2,700 and customer +3,000; after: exactly one 200, no money created) and "a double complete releases escrow once".

### 3. Sandbox top-ups in production
Attack: `POST /wallet/topup {amount: <max>, method: "jazzcash"}` credits any wallet instantly through the sandbox gateway. Configuring Stripe only diverts `card`. A provider can top up and then request a withdrawal; only the admin's manual review stands in the way.
Fix: new `SANDBOX_PAYMENTS` flag (on in development and tests, **off in production**). With it off, the sandbox gateway refuses with 403 and money can only come in through Stripe or PayFast. Documented in `.env.example`, the README and the OpenAPI description.
Verified: "instant sandbox top-ups are refused…": all four methods 403 and balance 0 with the flag off; 201 with it on.

### 4. Published admin password on production deployments
Attack: `render.yaml` runs with `NODE_ENV=production` and `AUTO_SEED=true`, so a fresh deploy creates `admin@localfix.test` / `Admin@1234`, the password in the README. Anyone could open the admin area: users' emails and phones, CNIC verification documents, payouts and platform settings.
Fix: in production the seed uses `SEED_ADMIN_PASSWORD` (at least 12 characters; render.yaml now generates it), or else a one-time random password printed to the owner's server log. Development and tests still use the demo password.
Verified: code path reviewed; development seed unchanged (all suites log in as admin). **Existing deployments must change the password by hand** (see Owner actions).

### 5. Double wallet payment
Attack (or an impatient double tap): three parallel `POST /requests/:id/payment {method: "wallet"}` calls each passed the "already paid?" check and each debited the wallet; only one Payment record could be created, so the rest of the money was lost (reproduced: 9,000 taken for a 3,000 job).
Fix: one escrow hold per hire, using an idempotency key in `ProcessedEvent` (`escrow:<request>:<assignedAt>`) inserted before any money moves. Any failure after the debit (for example a concurrent completion) reverses the debit, the promo count and the lock, so the customer can retry. A cash-to-wallet upgrade is a conditional update on `cash_due`.
Verified: "paying from the wallet twice at once debits the customer once" and "a failed wallet payment … can be retried after a top-up".

### 6. Pre-account takeover through Google sign-in
Attack: an attacker registers the victim's email with their own password and never verifies it. When the victim later uses "Sign in with Google", the accounts were linked by email and the attacker's password kept working on the victim's account. (Dormant until `GOOGLE_CLIENT_ID` is set.)
Fix: when Google links to an account whose email was never verified, that account's password, 2FA setup and sessions are wiped first (`tokenVersion` bump, `revokeAllSessions`).
Verified: "Google sign-in wipes a password planted by an unverified sign-up…": the planted password gets 401 and the owner is signed in.

### 7. Promo code over-redemption
Attack: parallel payments with a code limited to one use all passed the read-then-increment check (reproduced: `used` 3 with a limit of 1).
Fix: the limit check and increment are one atomic update; once-per-customer is enforced by a unique `promo:<code>:<customer>` key that is removed on a full refund, keeping the old "a refunded use does not count" rule. Both are undone if the payment fails.
Verified: "a promo code with a usage limit cannot be over-redeemed…".

### 8. 2FA skipped by password reset and Google sign-in
Attack: anyone with access to the inbox (reset link) or the Google account got a session without the authenticator code.
Fix: a reset on a 2FA account sets the new password but returns `user: null, twoFactorRequired: true` (the client already sends that case to the login page). Google sign-in on a 2FA account returns a ticket; the login page's existing code step takes over (`GoogleButton` `onTwoFactor`).
Verified: "a password reset does not skip two-step verification" and "Google sign-in still asks for the code…". All three account tests fail against the pre-audit `auth.js` and pass after.

### 9. Brute force across many IPs
Attack: the only limit was 20 attempts per 15 minutes **per IP**, so a botnet could try passwords or 2FA codes for one account indefinitely.
Fix: `loginAccountLimiter` (10 failed logins per account per 15 min) and `twoFactorAccountLimiter` (5 wrong codes per account per 15 min, keyed by the ticket's user); successful attempts are not counted. Trade-off: someone who knows an email can make that account wait 15 minutes (a password reset still works).
Verified: tests send attempts from different `X-Forwarded-For` addresses with rate limits on; before the fix all were 401/400, after the fix 429.

### 10. Paid AI open to anonymous callers
Attack: `POST /api/assistant/describe` needs no sign-in and reaches Azure OpenAI or Claude when they are configured, so a script rotating IPs could run up the AI bill.
Fix: guests always get the free rule engine; the paid models answer signed-in members only (the guest panel on Post Request keeps working). Prompt injection was also reviewed: the model has no tools, its output is a schema-validated JSON object rendered as text, and the system prompt contains no secrets, so injection can only change the suggestion shown to the person who typed it.
Verified: "guests get the free rule engine; only members reach the paid model". The existing Claude/Azure tests now run as a signed-in customer.

### 11. Double tip
Fix: the tip is recorded with a conditional update (`tip` still 0) before money moves, and reset if the debit fails.
Verified: "a double tip charges once".

### 12. Metrics endpoint
Fix: in production `/metrics` answers 404 unless `METRICS_TOKEN` is set; render.yaml now generates one.
Verified: "is not public in production when no METRICS_TOKEN is set".

### 13. Dependencies
`npm audit fix` (semver-compatible only) in server and client: server high-severity advisories 8 → 1, client 4 → 3. The three remaining client ones are the Node-only `ws` inside `socket.io-client`, which never runs in the browser (the "fix" npm offers is a downgrade to 4.2.0). Remaining moderates come from `@sentry/node` 9 (fix is the major 11). Both majors are left for a planned upgrade.

## Checked and fine

- **Access control (AC-01..18):** `/api/admin/*` is guarded inside both admin routers (`router.use(requireRole('admin'))`) and `/admin/integrations` in `MOUNTS`; roles come from the database, never from the JWT or the body. Every ID-based route checks ownership: requests, jobs (`loadParty`), offers, conversations and messages, disputes and evidence files, notifications, saved addresses, sessions, Stripe/PayFast status (scoped to the user), reviews and replies. Private files (dispute evidence, CNIC documents) are streamed only through authorised routes with path checks, never from `/uploads`.
- **Mass assignment (#8):** every `Object.assign`/spread of a body runs after a Zod schema that strips unknown keys and has no privileged fields; registration only accepts `customer`/`provider`. The scanner's 7 "critical" mass-assignment and prototype-pollution leads are false positives; `__proto__`, `constructor` and `$` keys are also stripped globally.
- **Client-trusted prices (#4):** escrow amounts come from the accepted offer, the fee from settings, and Stripe credits use Stripe's `amount_total`. The top-up amount is the customer's own choice, bounded by `maxTopup`.
- **Payment confirmation (#6):** the Stripe webhook verifies the signature on the raw body, before the JSON parser, and is 404 without a webhook secret; credits are idempotent (`ProcessedEvent`); the return path re-reads the session from Stripe and checks it belongs to the user. PayFast checks its hash, the amount against the stored order, and idempotency.
- **Wallet balance:** debits are atomic (`balance >= amount` in the update filter); payouts need admin approval.
- **Secrets (#3, #13):** no keys in git history, the client source or the built bundle; production source maps are off; `.env` is ignored; `.env.example` has placeholders only; `.dockerignore` excludes `.env`.
- **Injection (#14, IN-*):** MongoDB only, with no `$where`, eval or shell; operator keys are stripped from bodies; Express 5's simple query parser; user text is regex-escaped. CSV exports neutralise formula characters (IN-14).
- **XSS (#11):** no `dangerouslySetInnerHTML` or `innerHTML` in the client; React escapes output, and React 19 blocks `javascript:` URLs. Strict CSP (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`).
- **Uploads (#12):** memory storage, 5 MB and 6-file limits, MIME allow-list, then **re-encoded by sharp to WebP** (EXIF/GPS stripped) under random server-side names; `nosniff` on `/uploads`.
- **Sessions (SE-*):** HttpOnly, SameSite=Lax, Secure in production; 12 h sliding expiry; token version plus a per-device session record (revocable); the dev JWT secret is refused in production; render.yaml generates `JWT_SECRET`.
- **CSRF (E1):** state-changing API calls need `X-Requested-With`, there is no CORS, and Socket.IO has `cors: false`.
- **Passwords (E7, AU-*):** bcrypt; generic login error (no enumeration on login or forgot-password); hashed, single-use, 1 h reset tokens; reset and password change revoke every session; TOTP uses a timing-safe compare; recovery codes are hashed and single-use; dev links and codes only outside production.
- **SSRF (E2):** push endpoints are allow-listed to the real browser push services; upstream APIs use fixed base URLs with numeric/encoded parameters; assistant photos must be `data:` URLs.
- **Data exposure (E15):** the request serializer hides the exact address, pin, full name and phone from anyone but the parties and admins; `passwordHash`, 2FA secret, account numbers and document paths are `select: false`; logs redact credentials and cookies; the service worker caches only public API routes.
- **Headers (E5), errors (E11), audit log (LM-03), account deletion (DE-18):** helmet plus HSTS in production, no `X-Powered-By`, generic 500s with a request id, admin actions audited, and deletion refused while money is held or owed.

## Not applicable

- Supabase/Firebase rules and RLS (CL-01..05): not used (MongoDB through Mongoose on the server only).
- SQL injection, GraphQL, XML/XXE, SSTI, CMS (WordPress), mobile/desktop bundles, serverless/edge functions: none in this stack.
- OAuth redirect_uri/state (E19): Google sign-in uses the Identity Services ID-token flow (no redirect); the token is verified with RS256 against Google's keys, the audience and the issuer.

## Residual risks and notes

- Rate limits use express-rate-limit's in-memory store, which is fine for one instance. If the app ever runs on several instances, move them to a shared store (Redis). `trust proxy` is `1`, correct behind exactly one proxy (Render); when the API is exposed directly, `X-Forwarded-For` can be spoofed to dodge the per-IP limits (the per-account limits still apply).
- Referral farming (BL-10): a person with a customer account and an admin-verified provider account can complete a cash job between them to earn the referral bonus. Admin verification of providers is the control; consider paying the bonus only after a wallet-paid job.
- Registration says when an email is already registered (AU-07), a usability choice. A TOTP code can be reused within its 90-second window. CSP keeps `style-src 'unsafe-inline'` because Leaflet and Motion need it.
- `/api/docs` (OpenAPI with "try it") is public by design for this portfolio project; it uses the visitor's own session and adds no access.
- Unrelated to security: the Playwright test "the provider search suggests matching providers and opens one" (part of the uncommitted 7 Dec autocomplete work) is flaky, failing 5 of 16 runs in isolation: the click sometimes submits the search instead of choosing the option. It passed 25/25 in the first full run after these fixes.

## Verification summary

- `server`: 118 API tests pass, including 15 new ones in `tests/security.test.js`. Each attack test failed before its fix and passes after.
- `client`: 33 unit tests pass; production build succeeds; no secrets in `client/dist`.
- `npm run lint` and `npm run format:check` are clean.
- Playwright: 23 to 25 of 25 pass from run to run; the only failures are the flaky autocomplete test above.
