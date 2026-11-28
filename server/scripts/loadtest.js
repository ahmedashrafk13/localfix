// Read-path load test with autocannon.
//   node scripts/loadtest.js [baseUrl] [--duration=10] [--connections=50]
// Defaults: LOADTEST_URL or http://localhost:5050, 10 s per endpoint, 50 concurrent connections.
// Run it against a throwaway database: it only reads, but it does create analytics noise.
// Note: the API rate limiter (400 requests/min per IP) answers most of a single-IP load test with 429
// in production mode; run the target with NODE_ENV=development or raise the limit to measure the app itself.
import autocannon from 'autocannon';

const args = process.argv.slice(2);
const opt = (name, fallback) => Number(args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]) || fallback;
const base = (args.find((a) => !a.startsWith('--')) || process.env.LOADTEST_URL || 'http://localhost:5050').replace(/\/$/, '');
const duration = opt('duration', 10);
const connections = opt('connections', 50);

const ENDPOINTS = ['/api/health', '/api/categories', '/api/requests?status=open', '/api/stats/public'];

function run(url) {
  return new Promise((resolve, reject) => {
    autocannon({ url, connections, duration, headers: { 'X-Requested-With': 'LocalFix-loadtest' } }, (err, result) => (err ? reject(err) : resolve(result)));
  });
}

const rows = [];
for (const path of ENDPOINTS) {
  process.stderr.write(`load testing ${path} for ${duration}s with ${connections} connections...\n`);
  const r = await run(base + path);
  rows.push({
    endpoint: path,
    'req/s (avg)': Math.round(r.requests.average),
    'p50 ms': r.latency.p50,
    'p97.5 ms': r.latency.p97_5,
    'p99 ms': r.latency.p99,
    'non-2xx': r.non2xx,
    errors: r.errors + r.timeouts,
    requests: r.requests.total,
  });
}

console.table(rows);
// Markdown table for LOADTEST.md
const cols = Object.keys(rows[0]);
console.log(`\n| ${cols.join(' | ')} |\n| ${cols.map(() => '---').join(' | ')} |`);
for (const row of rows) console.log(`| ${cols.map((c) => (c === 'endpoint' ? `\`${row[c]}\`` : row[c])).join(' | ')} |`);
