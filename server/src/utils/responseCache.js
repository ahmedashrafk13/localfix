// Tiny in-process response cache for expensive, identical-for-everyone GET endpoints
// (public platform stats, category counts). These run several aggregations per call; the load test
// in server/LOADTEST.md showed them as the slowest read paths. A short TTL keeps the numbers fresh
// enough for a landing page while collapsing bursts of traffic into one database round.
//
// Single-instance only: with several API instances each keeps its own copy, which is fine for
// data that is allowed to be a few seconds stale. Disabled in tests so assertions see live data.
import { env } from '../config/env.js';

const store = new Map(); // key -> { body, expires }
const inflight = new Map(); // key -> Promise, so concurrent misses compute once

export function cacheResponse(ttlMs = 30_000) {
  const maxAge = Math.floor(ttlMs / 1000);
  return (req, res, next) => {
    if (env.isTest || req.method !== 'GET') return next();
    const key = req.originalUrl.replace(/^\/api\/v1(?=\/)/, '/api');
    const hit = store.get(key);
    if (hit && hit.expires > Date.now()) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
      return res.json(hit.body);
    }
    const pending = inflight.get(key);
    if (pending) {
      return pending.then(
        (body) => {
          res.setHeader('X-Cache', 'HIT');
          res.json(body);
        },
        () => next()
      );
    }
    let settle;
    const promise = new Promise((resolve, reject) => {
      settle = { resolve, reject };
    });
    promise.catch(() => {}); // a failed computation must not surface as an unhandled rejection
    inflight.set(key, promise);

    const json = res.json.bind(res);
    res.json = (body) => {
      inflight.delete(key);
      if (res.statusCode === 200) {
        store.set(key, { body, expires: Date.now() + ttlMs });
        settle.resolve(body);
        res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
      } else {
        settle.reject(new Error(`status ${res.statusCode}`));
      }
      res.setHeader('X-Cache', 'MISS');
      return json(body);
    };
    res.on('close', () => {
      if (inflight.get(key) === promise) {
        inflight.delete(key);
        settle.reject(new Error('closed'));
      }
    });
    next();
  };
}

/** Drops cached entries whose key starts with the prefix (or everything), e.g. after an admin edit. */
export function invalidateResponseCache(prefix = '') {
  for (const key of store.keys()) if (key.startsWith(prefix)) store.delete(key);
}
