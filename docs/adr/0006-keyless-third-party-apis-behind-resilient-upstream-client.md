# 6. Third-party APIs behind a resilient upstream client, keyless by default

Date: 2026-11-10

## Status

Accepted

## Context

Address search, reverse geocoding, travel time and weather make the product noticeably better, but every outside dependency can be slow, rate-limited or down, and paid APIs need keys that graders and contributors do not have. Calls made from the browser would also leak keys and force a looser Content Security Policy.

## Decision

- All outbound calls are made by the server through `integrations/upstream.js#createUpstream`, which provides a timeout, one jittered retry on network errors, timeouts, 5xx and 429, a circuit breaker (opens after 5 consecutive failures, 30 s cool-down, half-open probe), a TTL plus LRU cache with in-flight de-duplication, stale-if-error answers, and an optional throttle.
- Default providers need no account: Photon and Nominatim (OpenStreetMap) for geocoding, OSRM for routing, Open-Meteo for weather. Keyed providers are optional upgrades: Google Places when `GOOGLE_MAPS_API_KEY` is set (OpenStreetMap remains the fallback), the Claude API for the request assistant when `ANTHROPIC_API_KEY` is set (a rule engine otherwise).
- `EXTERNAL_APIS=false` disables every outbound call. Each adapter has an injection point so tests run offline with fakes.
- Breaker state and counters are exposed in `/api/health` and the admin Integrations page.

## Consequences

- The app works with zero configuration and degrades feature by feature, never as a whole page failing.
- Public OpenStreetMap services have usage policies (one request per second for Nominatim, identifying User-Agent); heavy production use should move to self-hosted instances via the `*_URL` settings or to the keyed providers.
- Caches are per process and in memory, so they reset on restart and are not shared between instances.
