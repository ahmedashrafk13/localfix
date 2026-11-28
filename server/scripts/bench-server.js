// Starts the API for benchmarking: production mode, JSON logs, but WITHOUT the per-IP rate limits,
// because a load generator on one machine is a single IP and would otherwise measure only 429s.
// Never use this to serve real traffic.
//   MONGO_URI=mongodb://127.0.0.1:27041/ node scripts/bench-server.js   (then: npm run loadtest -- http://localhost:5063)
import http from 'node:http';

process.env.NODE_ENV ||= 'production';
process.env.PORT ||= '5063';
process.env.JWT_SECRET ||= 'benchmark-only-secret-not-for-production-use-0123456789';
process.env.AUTO_SEED = 'false';
process.env.RATE_LIMITS = 'false';
process.env.LOG_LEVEL ||= 'warn';

const { env } = await import('../src/config/env.js');
const { connectDB } = await import('../src/config/db.js');
const { createApp } = await import('../src/app.js');

await connectDB();

http.createServer(createApp()).listen(env.PORT, () => console.log(`bench server on http://localhost:${env.PORT} (rate limits off)`));
