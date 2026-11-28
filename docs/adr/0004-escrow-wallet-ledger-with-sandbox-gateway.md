# 4. Escrow through a wallet ledger, with a sandbox payment gateway

Date: 2026-11-15

## Status

Accepted

## Context

Customers worry about paying in advance for work that is never done; providers worry about not being paid after the work. The platform also needs a commission to be viable. A real payment gateway requires a registered merchant account, which a student project cannot open, yet the full money flow (hold, release, refund, dispute, payout) has to be demonstrable and tested. Pakistan is still largely a cash market, so cash jobs must remain possible.

## Decision

- Every user has a `Wallet` in whole rupees. The only code that changes a balance is `services/wallet.js#move`, which does the balance check and `$inc` in one atomic `findOneAndUpdate` and writes a signed `Transaction` with `balanceAfter`. Invariant: a wallet's balance equals the sum of its transactions.
- A hired job gets one `Payment` (unique per request). Method `wallet`: the price is debited from the customer into escrow (`held`) and released to the provider less commission when the customer confirms completion. Method `cash`: the job is recorded as `cash_due` and the commission is charged to the provider's wallet at completion.
- Cancellation refunds escrow. An open dispute freezes the payment; an admin resolves it as a full refund, a partial refund, a release, or no action, including claw-back from the provider if the money was already released.
- Wallet top-ups go through a pluggable gateway interface (`setGateway`). The bundled sandbox approves every charge except the token `tok_decline`.
- Commission percentage is a runtime platform setting (default 10 percent).

## Consequences

- The whole money lifecycle is real code with tests, not a mock-up; only the card charge itself is simulated.
- Escrow and commission are not wallets, so the ledger is single-entry per user; platform totals are reconciled from `Payment` documents.
- No multi-document transactions are used (the development database is standalone). Operations are ordered so a failure is safe: the customer is debited before the payment record is created. Moving to `withTransaction` on a replica set is a planned improvement.
- Going live requires a real gateway adapter, webhook verification and idempotency keys.
