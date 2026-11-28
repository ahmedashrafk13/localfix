# 7. Embedded MongoDB for zero-setup development and tests

Date: 2026-10-06

## Status

Accepted

## Context

Team members and graders run the project on Windows laptops without admin rights or Docker. Installing and configuring MongoDB is the most common reason a MERN project "does not run" for a reviewer. Tests also need an isolated database that starts clean.

## Decision

- When `MONGO_URI` is empty, `config/db.js` starts `mongodb-memory-server` with a persistent WiredTiger data directory (`server/.data/db`, port `LOCAL_DB_PORT`), so development data survives restarts.
- On start, if the users collection is empty and `AUTO_SEED` is on, the demo dataset is loaded (providers, customers, requests in every state, chats, payments, disputes, reviews). `npm run seed` reloads it.
- Tests use an in-memory instance per run and never touch the developer's data.
- Production always uses `MONGO_URI` (MongoDB Atlas or the `mongo:7` container in `docker-compose.yml`).
- The MongoDB binary download is cached under `server/node_modules/.cache` (and in CI) to avoid repeated downloads.

## Consequences

- `npm install` then `npm run dev` gives a working, populated app with demo logins.
- The embedded server is a standalone instance, so multi-document transactions are unavailable in development; code must not depend on them (see ADR 0004).
- The first run downloads a MongoDB binary (around 280 MB).
- Auto-seeding uses `countDocuments`, not `estimatedDocumentCount`, because collection metadata can be stale after an unclean shutdown of the embedded server.
