# 10. Observability: structured logs, Prometheus metrics, health probes and Sentry

Date: 2026-11-29

## Status

Accepted

## Context

The API already generated a correlation id per request and returned it in 5xx error bodies, but logs were unstructured `console` and `morgan` lines, there were no metrics, and one `/api/health` endpoint mixed liveness with database readiness. When a user reports "payment failed", an operator needs to find that request, see what the system was doing, and know whether the problem is the app, the database or an upstream API.

## Decision

- Logging: pino, JSON in production, one line per request with method, route, status, duration and the request id, and the same id on every log line written while handling the request. Development output is human-readable; tests are silent. Secrets (cookies, authorization headers, passwords) are redacted.
- Metrics: prom-client exposes `GET /metrics` in Prometheus text format: `localfix_http_request_duration_seconds` labelled by method, route template (not raw URL, to bound cardinality) and status code; business counters for requests, offers and payment events; an open-socket gauge; and the default Node.js process metrics. `METRICS_TOKEN` puts the endpoint behind a bearer token.
- Probes: `GET /api/health` is liveness and returns 200 whenever the process can answer (database and integration state are reported in the body); `GET /api/ready` is readiness and returns 503 while MongoDB is not connected.
- Errors: when `SENTRY_DSN` is set, unhandled server errors are reported to Sentry tagged with the request id. Without it, nothing is sent anywhere.
- Shutdown: on `SIGTERM` or `SIGINT` the server stops accepting connections, closes sockets, waits up to 10 seconds for in-flight requests, closes MongoDB, flushes logs and exits, so deploys do not cut requests mid-way.

## Consequences

- A request id from a user's error message leads straight to every log line and Sentry event for that request.
- Standard tools (Grafana, Prometheus, any log shipper) can be attached without code changes.
- `/metrics` must not be open on the internet: set `METRICS_TOKEN` in production, or scrape it on a private network.
- Logging adds a small per-request cost; route-pattern labels keep metric cardinality bounded.
