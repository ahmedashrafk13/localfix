# Architecture decision records

Each record explains one significant decision: the context, what was decided and the consequences. Format and process: [ADR 0001](0001-record-architecture-decisions.md).

| No. | Decision | Status |
| --- | --- | --- |
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-mern-monolith-with-versioned-rest-api.md) | MERN modular monolith with a versioned REST API | Accepted |
| [0003](0003-reverse-bidding-marketplace-model.md) | Reverse-bidding marketplace model | Accepted |
| [0004](0004-escrow-wallet-ledger-with-sandbox-gateway.md) | Escrow through a wallet ledger, with a sandbox payment gateway | Accepted |
| [0005](0005-cookie-jwt-sessions-with-device-revocation-and-totp.md) | Cookie-held JWT sessions with device revocation and TOTP two-factor | Accepted |
| [0006](0006-keyless-third-party-apis-behind-resilient-upstream-client.md) | Third-party APIs behind a resilient upstream client, keyless by default | Accepted |
| [0007](0007-embedded-mongodb-for-zero-setup-development.md) | Embedded MongoDB for zero-setup development and tests | Accepted |
| [0008](0008-socketio-for-realtime-chat-and-job-updates.md) | Socket.IO for realtime chat and job updates | Accepted |
| [0009](0009-site-office-design-system.md) | "Site office" design system: charcoal, warm paper and safety yellow | Accepted |
| [0010](0010-observability-pino-prometheus-sentry.md) | Observability: structured logs, Prometheus metrics, health probes and Sentry | Accepted |
| [0011](0011-stripe-checkout-and-twilio-verify-behind-feature-flags.md) | Stripe Checkout and Twilio Verify, enabled by configuration | Accepted |

To add a record, copy the newest file, take the next number, and add a row here. Do not edit an accepted record's decision; supersede it with a new one.
