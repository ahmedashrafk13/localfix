# 5. Cookie-held JWT sessions with device revocation and TOTP two-factor

Date: 2026-11-15

## Status

Accepted

## Context

The SPA and the API share an origin. Tokens kept in `localStorage` are readable by any injected script; pure stateless JWTs cannot be revoked when a phone is lost; server-side session stores add a lookup per request anyway. The marketplace moves money, so users need to see and sign out their devices and to protect accounts with a second factor, without depending on SMS (no affordable provider for a student project).

## Decision

- The session is a JWT (claims `sub`, `role`, `tv` token version, `sid` device session id) in an `httpOnly`, `SameSite=Lax`, production-`Secure` cookie named `lf_session`, valid for `SESSION_HOURS` with sliding refresh. A bearer token is accepted for non-browser clients.
- Each sign-in creates a `Session` document (device label, truncated IP, method, 30-day TTL). `loadUser` and the Socket.IO handshake reject tokens whose session is revoked. Users can revoke one device or all others.
- `tokenVersion` on the user is bumped by a password change or reset and by an admin suspension, which invalidates every existing token at once.
- CSRF: `SameSite=Lax` plus a mandatory `X-Requested-With` header on every non-GET API request.
- Two-factor authentication is TOTP (RFC 6238) implemented with Node's `crypto`, with ten hashed single-use recovery codes. A correct password with 2FA enabled yields a five-minute ticket, not a session.
- Google sign-in verifies the ID token signature, issuer and audience on the server.

## Consequences

- Scripts cannot read the session; stolen-device and password-change scenarios are covered.
- Each authenticated request costs a user lookup and a session lookup (both by `_id`); session "last seen" writes are throttled to once per five minutes.
- Recovery when a user loses both the authenticator and the recovery codes is a manual admin operation for now.
