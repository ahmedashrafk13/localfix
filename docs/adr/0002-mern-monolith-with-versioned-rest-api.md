# 2. MERN modular monolith with a versioned REST API

Date: 2026-10-06

## Status

Accepted

## Context

The course requires the MERN stack (MongoDB, Express, React, Node). The team is small, hosting is free tier, and the product has a handful of tightly related domains (requests, offers, chat, payments, moderation) that share users and permissions. Microservices would add network boundaries, distributed transactions and deployment overhead with no team or scaling reason to justify them. A mobile app or partner integration may want the API later, so its contract must be stable and documented.

## Decision

- One Node process serves the REST API, the Socket.IO server and, in production, the built React app. Same origin means one cookie, no CORS, and one deploy.
- Inside the process the code is modular: one router per resource, listed as data in `server/src/routes/index.js` (`MOUNTS`); business rules in `services/`; schemas in `models/`; third-party adapters in `integrations/`.
- The API is mounted at `/api/v1` (the stable contract) and `/api` (an alias used by the web client). Breaking changes would go to `/api/v2` while v1 keeps working.
- The API is described by an OpenAPI 3.1 document served at `/api/docs`. A test walks every route in `MOUNTS` and fails if the document and the real routes differ in either direction.

## Consequences

- Simple to run, deploy and debug; a single `npm run dev`.
- Module boundaries are enforced by convention and review rather than by the network, so they need discipline.
- Scaling is vertical first. Horizontal scaling needs shared state for sockets and rate limits (see ADR 0008).
- The contract test makes undocumented endpoints impossible to merge, at the cost of updating the OpenAPI document with every new route.
