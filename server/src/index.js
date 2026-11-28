import http from 'node:http';
import { createApp } from './app.js';
import { connectDB, disconnectDB } from './config/db.js';
import { env } from './config/env.js';
import { User } from './models/User.js';
import { seedDatabase } from './seed/seed.js';
import { closeSocket, initSocket } from './socket/index.js';
import { flushLogs, log } from './utils/logger.js';
import { flushSentry, initSentry } from './utils/sentry.js';

const logger = log('server');
const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main() {
  await initSentry();
  await connectDB();

  if (env.AUTO_SEED && (await User.countDocuments({})) === 0) {
    logger.info('empty database detected, loading sample data');
    await seedDatabase({ log: true });
  }

  const app = createApp();
  const server = http.createServer(app);
  // Slightly longer than typical load balancer idle timeouts, so the proxy closes idle sockets first.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  initSocket(server);

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT, env: env.NODE_ENV }, `LocalFix API listening on http://localhost:${env.PORT}`);
  });

  let stopping = false;
  /**
   * Graceful shutdown: stop accepting connections, close realtime sockets, let in-flight HTTP
   * requests finish (up to SHUTDOWN_TIMEOUT_MS), then close the database and flush logs.
   */
  const shutdown = async (signal, exitCode = 0) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    const hardStop = setTimeout(() => {
      logger.error('shutdown timed out; forcing exit');
      process.exit(exitCode || 1);
    }, SHUTDOWN_TIMEOUT_MS);
    hardStop.unref();

    try {
      await closeSocket();
      await new Promise((resolve) => {
        // close() stops new connections and waits for open ones. Keep-alive sockets only become
        // idle after their in-flight request ends, so keep sweeping idle ones until all are gone.
        const sweep = setInterval(() => server.closeIdleConnections(), 200);
        server.close(() => {
          clearInterval(sweep);
          resolve();
        });
        server.closeIdleConnections();
      });
      await disconnectDB();
      logger.info('shutdown complete');
    } catch (err) {
      logger.error({ err }, 'error during shutdown');
      exitCode ||= 1;
    }
    await flushSentry();
    await flushLogs();
    process.exit(exitCode);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // A promise nobody handled or an exception that escaped means the process state is unknown:
  // record it, then exit non-zero so the supervisor restarts a clean instance.
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'unhandled promise rejection');
    shutdown('unhandledRejection', 1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception');
    shutdown('uncaughtException', 1);
  });
}

main().catch(async (err) => {
  logger.fatal({ err }, 'failed to start');
  await flushLogs();
  process.exit(1);
});
