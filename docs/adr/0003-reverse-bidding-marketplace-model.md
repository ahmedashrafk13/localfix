# 3. Reverse-bidding marketplace model

Date: 2026-10-06

## Status

Accepted

## Context

In Islamabad and Rawalpindi people find plumbers and electricians through word of mouth and Facebook groups. Prices are opaque, quality is unverified, and the customer has to call around. Two marketplace models were considered: a fixed-price catalogue (the platform sets prices per service) and reverse bidding (the customer describes the job and providers quote). Repair work varies too much for fixed prices to be fair, and the project proposal's success criteria are built around competing offers (offers per request, time to first offer, conversion to hire).

## Decision

- A customer posts a service request with category, description, photos, area, budget range and urgency.
- Verified providers whose category matches and who serve that city or area are notified and can send one offer each (price, arrival time, warranty, whether materials are included). An offer can be edited while pending; previous prices are kept in its history.
- The customer compares offers (sortable by price, rating, experience and arrival), chats with providers, and accepts one. Accepting is a conditional update on `status: 'open'`, so only one acceptance can win; the other pending offers are rejected.
- The exact address is revealed only to the hired provider. If that provider drops out, the request reopens and the other offers are revived.

## Consequences

- Prices are set by competition, and the platform's metrics map directly to the proposal's success criteria.
- Providers must be gated (ID verification by an admin) or the model invites spam quotes.
- The request page is the most complex screen in the product: offers, chat, payment, progress, disputes and reviews all hang off it.
- A request with no offers is a failed experience, so matching, push notifications and price guidance matter for liquidity.
