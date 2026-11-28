# 8. Socket.IO for realtime chat and job updates

Date: 2026-10-06

## Status

Accepted

## Context

Chat between customers and providers, new-offer alerts, typing indicators, presence and live job progress all need server push. Polling would add latency and load; raw WebSockets would need reconnection, heartbeats and fallbacks written by hand. Users on mobile networks drop connections often.

## Decision

- Socket.IO runs on the same HTTP server and origin as the API. The handshake authenticates with the same `lf_session` cookie and the same checks as HTTP requests (active user, token version, unrevoked device session). CORS stays closed.
- Each connection joins a private room `user:<id>`. The server only emits to rooms (`emitToUser`, `emitToUsers`); clients cannot join arbitrary rooms. Events: `request:new`, `offer:new`, `request:updated`, `message:new`, `message:removed`, `conversation:read`, `typing`, `notification:new`, `account:updated`.
- Writes go through the REST API, never through the socket; the socket only carries notifications of change, so the HTTP layer remains the single place for validation and authorisation. The only client-to-server events are `typing` (relayed after a membership check) and `presence:query`.
- Web Push complements the socket for users whose app is closed.

## Consequences

- One security model for HTTP and realtime; a revoked session loses both.
- Presence and room membership live in process memory, which limits the deployment to one instance until the Socket.IO Redis adapter and sticky sessions are added.
- Clients must tolerate missed events (reconnects) by refetching when they resubscribe; events carry ids, not full documents.
