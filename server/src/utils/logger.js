// Structured logging for the whole server (pino).
// - Production: one JSON object per line, ready for any log shipper (Render, Loki, Datadog, CloudWatch).
// - Development: the same records, printed as short readable lines without extra dependencies.
// - Tests: silent, so test output stays readable.
// Every HTTP log line carries `reqId`, the same correlation id the API returns in X-Request-Id.
import pino from 'pino';
import { pinoHttp } from 'pino-http';
import { env } from '../config/env.js';

/** Paths that must never reach a log line. pino replaces them with "[redacted]". */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.secret',
  '*.ticket',
  'err.config.headers',
];

const LEVEL_NAMES = { 10: 'TRACE', 20: 'DEBUG', 30: 'INFO', 40: 'WARN', 50: 'ERROR', 60: 'FATAL' };

/** Minimal dev formatter: "12:03:04 INFO  [db] connected ...". Avoids shipping pino-pretty. */
function devStream() {
  return {
    write(line) {
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        process.stdout.write(line);
        return;
      }
      const { time, level, msg, scope, reqId, err, req, res, responseTime, pid: _pid, hostname: _host, ...rest } = rec;
      const t = new Date(time).toTimeString().slice(0, 8);
      const tag = scope ? `[${scope}] ` : '';
      const http = req ? `${req.method} ${req.url} ${res?.statusCode ?? ''} ${responseTime ?? ''}ms ` : '';
      const extra = Object.keys(rest).length ? ` ${JSON.stringify(rest)}` : '';
      const out = `${t} ${(LEVEL_NAMES[level] || level).padEnd(5)} ${tag}${http}${msg || ''}${reqId ? ` reqId=${reqId}` : ''}${extra}\n`;
      (level >= 50 ? process.stderr : process.stdout).write(out);
      if (err?.stack) process.stderr.write(`${err.stack}\n`);
    },
  };
}

const level = env.isTest ? 'silent' : env.LOG_LEVEL || (env.isProd ? 'info' : 'debug');

export const logger = pino(
  {
    level,
    base: env.isProd ? { service: 'localfix-api' } : undefined,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label, number) => (env.isProd ? { level: label } : { level: number }) },
  },
  env.isProd ? pino.destination({ sync: false }) : devStream()
);

/** Child logger for one subsystem, e.g. log('db').info('connected'). */
export const log = (scope) => logger.child({ scope });

const QUIET_PATHS = /^\/(?:api\/(?:v1\/)?(?:health|ready)$|metrics$|assets\/|uploads\/|sw\.js$|favicon)/;

/** Per-request logging. Uses the correlation id set earlier in app.js, so logs and responses match. */
export const httpLogger = pinoHttp({
  logger,
  genReqId: (req) => req.id,
  customAttributeKeys: { reqId: 'reqId' },
  // Health probes and static assets would drown out real traffic.
  autoLogging: { ignore: (req) => QUIET_PATHS.test(req.url.split('?')[0]) },
  customLogLevel: (req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
  customSuccessMessage: () => 'request completed',
  customErrorMessage: () => 'request failed',
  serializers: {
    req: (req) => ({ method: req.method, url: req.url, ip: req.remoteAddress }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
});

/** Flushes buffered production logs before the process exits. */
export function flushLogs() {
  return new Promise((resolve) => {
    try {
      logger.flush?.((err) => resolve(err));
    } catch {
      resolve();
    }
    setTimeout(resolve, 500).unref();
  });
}
