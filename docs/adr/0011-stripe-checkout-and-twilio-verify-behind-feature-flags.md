# 11. Stripe Checkout and Twilio Verify, enabled by configuration

Status: Accepted (2026-11-29)

## Context

ADR 0004 shipped a sandbox payment gateway so the escrow flow could be demonstrated without a merchant
account, and phone numbers were stored but never verified. Both were the most visible gaps between the
project and a production marketplace: money entering the system was simulated, and the "verified" trust
signals did not cover the one contact detail customers rely on.

The project still has to run with zero accounts for coursework, CI and new contributors.

## Decision

- Card top-ups use **Stripe Checkout** (hosted payment page) when `STRIPE_SECRET_KEY` is set. The server
  creates the session; the browser is redirected; card data never touches LocalFix, keeping the app out
  of PCI DSS scope beyond SAQ A.
- The wallet is credited only from Stripe's own data: the signed `checkout.session.completed` webhook, or
  a server-side re-read of the session when the customer returns. Both paths share one function guarded by
  a unique `ProcessedEvent` key, so retries and races credit exactly once.
- Phone verification uses **Twilio Verify** when the three `TWILIO_*` variables are set. Twilio generates,
  delivers, rate-limits and checks the code; LocalFix never stores it. A number can be verified on one
  account only, and changing the number clears the verified mark.
- Without keys, the sandbox gateway and a development verifier (code returned as `devCode`, never in
  production) keep every flow usable. Tests inject in-process fakes through `setStripeClient` and
  `setSmsVerifier`.
- Twilio is called over its REST API with `fetch` (two endpoints) rather than the SDK; Stripe uses the
  official SDK because webhook signature verification must match Stripe's scheme exactly.

## Consequences

- Real card payments are one environment variable away, and test mode works without merchant approval.
- Local wallets (JazzCash, Easypaisa) remain on the sandbox until a Pakistani gateway is added through
  the same seam and idempotency pattern.
- Refunds go to the LocalFix wallet, not back to the card; card refunds would need the Stripe Refunds API.
- The webhook route lives outside `/api` and is not in the OpenAPI document, because it is not part of
  the client contract; it is documented in `docs/API.md` and the runbook.
