# LocalFix API guide

A short orientation to the REST API. The complete, always-current reference is the OpenAPI 3.1 document, served by the running server:

- Interactive reference: `http://localhost:5000/api/docs`
- Raw document: `http://localhost:5000/api/openapi.json`

The test suite fails if the document and the real routes differ, so the reference cannot drift from the code.

## Base URLs and versioning

| Base | Use |
| --- | --- |
| `/api/v1` | Stable contract. Use this from any client other than the bundled web app. |
| `/api` | Alias of the current version, used by the web client. |

A breaking change would ship as `/api/v2` while `/api/v1` keeps working. Additive changes (new fields, new endpoints) happen within a version.

In development the API listens on port 5000, and the Vite dev server on 5173 proxies `/api` to it. In production one server serves both the API and the web app.

## Authentication

Sign in with `POST /auth/login`. On success the server sets an `httpOnly` cookie named `lf_session` and returns the user. Send the cookie with later requests. Non-browser clients may send the same JWT as `Authorization: Bearer <token>` instead.

If the account has two-factor authentication enabled, login returns `{ "twoFactorRequired": true, "ticket": "..." }` and no cookie. Complete the sign-in by posting the ticket and the authenticator (or recovery) code to the two-factor endpoint listed in the reference.

Sessions are tied to a device record. `GET /auth/sessions` lists them; a user can revoke one (`DELETE /auth/sessions/:id`) or all others (`POST /auth/sessions/revoke-others`).

## Required header on writes

Every request whose method is not `GET`, `HEAD` or `OPTIONS` must carry an `X-Requested-With` header (any value), unless it authenticates with an `Authorization` header. Without it the server answers:

```http
HTTP/1.1 403 Forbidden

{ "error": { "message": "Missing X-Requested-With header." } }
```

This is the CSRF defence for cookie-authenticated requests: a cross-site form cannot set custom headers.

## Errors

All errors share one envelope:

```json
{
  "error": {
    "message": "Human-readable explanation, safe to show to the user.",
    "fields": { "amount": "The minimum top-up is Rs 100." },
    "requestId": "0b7e9a3e-4f8e-4c55-9d0a-2f0c7d1e8a11"
  }
}
```

- `fields` appears on validation errors (400), keyed by the input field path.
- `requestId` appears on 5xx errors. Every response also carries it in the `X-Request-Id` header; quote it when reporting a problem. A client may supply its own `X-Request-Id` (8 to 64 characters of letters, digits, `.`, `_` or `-`).

| Status | Meaning |
| --- | --- |
| 400 | Invalid input, invalid JSON, or a business rule rejected the values |
| 401 | Not signed in, or the session is no longer valid |
| 402 | Payment problem: wallet balance too low, or the gateway declined the charge |
| 403 | Signed in but not allowed (wrong role, not the owner, unverified provider, missing `X-Requested-With`) |
| 404 | Not found, including malformed ids |
| 409 | Conflict with the current state (offer no longer pending, job already paid, duplicate record) |
| 413 | Body larger than 200 KB, or an image larger than 5 MB |
| 429 | Rate limit exceeded |
| 503 | A required upstream service is unavailable, or the service is not ready |

## Pagination

List endpoints accept `page` (from 1) and `limit` (capped per endpoint, typically 50) and return:

```json
{ "items": [], "total": 24, "page": 1, "pages": 2, "limit": 12 }
```

## Rate limits

Limits are per client IP. Responses include the standard `RateLimit` and `RateLimit-Policy` headers (IETF draft 7).

| Scope | Limit |
| --- | --- |
| Whole API | 400 requests per minute |
| Writes such as offers, reviews, top-ups, reports | 40 per minute |
| Sign-in, registration, password reset, 2FA | 20 per 15 minutes |

## Uploads

Image fields use `multipart/form-data` (JPEG, PNG or WebP, at most 5 MB each). Images are re-encoded to WebP on the server. When a multipart request also carries structured data, it is sent as a JSON string in a `data` field; the reference shows the exact fields per endpoint.

## Realtime

The web app also connects to Socket.IO at `/socket.io` with the same cookie. The socket only notifies of changes (`offer:new`, `request:updated`, `message:new`, `notification:new` and others, listed in [ARCHITECTURE.md](ARCHITECTURE.md#10-realtime)); all writes go through the REST API.

## Examples

Start the server with `npm run dev` from the project root (demo data is loaded automatically). The examples use the demo customer account.

Sign in and keep the cookie in a file:

```bash
curl -s -c lf.cookies -H "Content-Type: application/json" -H "X-Requested-With: curl" \
  -d '{"email":"ayesha@localfix.test","password":"Demo@1234"}' \
  http://localhost:5000/api/v1/auth/login
```

List open plumbing requests in Islamabad, newest first (public, no sign-in needed):

```bash
curl -s "http://localhost:5000/api/v1/requests?category=plumbing&city=Islamabad&sort=newest&limit=5"
```

Read the signed-in user's wallet balance and recent ledger lines:

```bash
curl -s -b lf.cookies http://localhost:5000/api/v1/wallet
```

Card top-ups use Stripe Checkout when the server has Stripe keys: `POST /api/wallet/checkout {"amount":2000}` returns a hosted `url`; Stripe calls `POST /webhooks/stripe` (signed, outside `/api`) and the wallet is credited once. Without Stripe, add Rs 2,000 through the sandbox gateway (use `"token":"tok_decline"` to see a declined payment):

```bash
curl -s -b lf.cookies -H "Content-Type: application/json" -H "X-Requested-With: curl" \
  -d '{"amount":2000,"method":"jazzcash"}' \
  http://localhost:5000/api/v1/wallet/topup
```

Check service health:

```bash
curl -s http://localhost:5000/api/health
```
