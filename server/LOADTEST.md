# Load test results

Date: 2026-11-29. Machine: Windows 10 laptop, Intel Core i5-8265U (4 cores / 8 threads, 1.6 GHz), 13 GB RAM.
Database: embedded MongoDB (mongodb-memory-server) on the same laptop, loaded with the standard seed data.
Load generator: autocannon on the same machine, 50 concurrent connections, 10 seconds per endpoint.
Script: [`scripts/loadtest.js`](scripts/loadtest.js) (`npm run loadtest -- <baseUrl>`).

The generator, the API and MongoDB share one laptop CPU, so these figures are a floor rather than a
production capacity estimate. They are most useful as a baseline to compare future changes against.

## Run 1: the application itself (rate limits off)

```
MONGO_URI=mongodb://127.0.0.1:27041/ node scripts/bench-server.js     # production mode, port 5063, limits off
node scripts/loadtest.js http://localhost:5063 --duration=10 --connections=50
```

`scripts/bench-server.js` starts this version of the API in production mode (JSON logs at `warn`) with the
per-IP rate limiters disabled, because a single load generator is one IP address.

| endpoint | req/s (avg) | p50 ms | p97.5 ms | p99 ms | non-2xx | errors | requests |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/api/health` | 4166 | 10 | 24 | 30 | 0 | 0 | 45821 |
| `/api/categories` | 528 | 89 | 136 | 153 | 0 | 0 | 5276 |
| `/api/requests?status=open` | 144 | 328 | 479 | 521 | 0 | 0 | 1438 |
| `/api/stats/public` | 63 | 744 | 1169 | 1179 | 0 | 0 | 625 |

Findings:

- `/api/health` shows the cost of the HTTP stack itself (Express, helmet, compression, logging, metrics): about 4,000 req/s at 10 ms p50.
- `/api/stats/public` (home page figures) recomputes several aggregations on every call. At 63 req/s with a
  744 ms median it is the first thing to cache: a 30 to 60 second in-memory cache would make it as cheap as `/health`.
- `/api/categories` also aggregates provider counts per request; it changes rarely and is a good candidate for the same cache.
- `/api/requests?status=open` is a paginated query with population; 144 req/s is acceptable for this scale but
  should be rechecked once the request collection grows (indexes on `status` + `createdAt` exist).

## Run 2: the development preview with rate limits on

```
node scripts/loadtest.js http://localhost:5050 --duration=10 --connections=50
```

This targeted the already-running preview server on port 5050, which runs the code from before the
observability changes (it was not restarted). Its API rate limiter (400 requests per minute per IP) is active,
so almost every response is a `429 Too Many Requests`:

| endpoint | req/s (avg) | p50 ms | p97.5 ms | p99 ms | non-2xx | errors | requests |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/api/health` | 3527 | 12 | 37 | 47 | 34860 | 0 | 35259 |
| `/api/categories` | 4001 | 11 | 31 | 36 | 40005 | 0 | 40005 |
| `/api/requests?status=open` | 4026 | 11 | 31 | 36 | 44280 | 0 | 44280 |
| `/api/stats/public` | 4071 | 11 | 30 | 35 | 44774 | 0 | 44774 |

What this shows: under a flood from one client the limiter rejects excess traffic cheaply (about 4,000
rejections per second at 11 ms p50, zero errors or timeouts) and the database is never touched by the overflow.

## After: 30-second response cache on the aggregate endpoints (2026-11-29)

The first run showed `/api/stats/public` and `/api/categories` recomputing several MongoDB
aggregations on every call. Both now go through `src/utils/responseCache.js`: a 30-second
in-process cache with request coalescing (concurrent misses compute once), invalidated when an
admin edits categories, and disabled in tests. Same machine, same data, same command
(`RATE_LIMITS=false` via `scripts/bench-server.js`, 50 connections, 8 s per endpoint):

| endpoint | before req/s | after req/s | before p99 ms | after p99 ms |
| --- | --- | --- | --- | --- |
| `/api/categories` | 507 | 4400 | 160 | 18 |
| `/api/stats/public` | 49 | 2206 | 1360 | 55 |
| `/api/requests?status=open` (uncached, per-user filters) | 136 | 128 | 772 | 636 |

`/api/requests` is deliberately not cached: results depend on filters, distance and the viewer.
Next step there would be a compound index review with `explain()` on the open-requests query.
