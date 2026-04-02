/**
 * Application entry point.
 *
 * Responsibilities:
 * 1. Validate environment configuration at startup (fail fast on bad config).
 * 2. Create the Express application and infrastructure services.
 * 3. Start the HTTP server.
 * 4. Handle graceful shutdown — close the server, then destroy DB pools.
 */

// env.ts must be the very first import so Zod validation runs before anything else.
import './infrastructure/config/env';

import http from 'http';
import { createApp } from './app';
import { appConfig } from './infrastructure/config/AppConfig';
import { logger } from './infrastructure/logging/Logger';
import { DatabaseRegistry } from './infrastructure/database/connections/DatabaseRegistry';
import { verifyAuthConfig } from './infrastructure/auth/auth-startup-check';

async function bootstrap(): Promise<void> {
  // ─── Auth configuration check (fail fast) ──────────────────────────────
  const authCheck = verifyAuthConfig();
  for (const w of authCheck.warnings) {
    logger.warn(`[AUTH] ${w}`);
  }
  if (!authCheck.ok) {
    for (const e of authCheck.errors) {
      logger.fatal(`[AUTH] ${e}`);
    }
    logger.fatal('[AUTH] Auth configuration check FAILED. Fix the errors above and restart.');
    process.exit(1);
  }

  const { app, registry } = createApp();
  const server = http.createServer(app);

  server.listen(appConfig.app.port, () => {
    logger.info('Server started', {
      name: appConfig.app.name,
      version: appConfig.app.version,
      port: appConfig.app.port,
      env: appConfig.app.env,
    });
  });

  // ─── Graceful shutdown ────────────────────────────────────────────────────
  // Shutdown order:
  //   1. Stop accepting new HTTP connections (server.close).
  //   2. Wait for in-flight requests to complete.
  //   3. Drain and destroy all DB connection pools (registry.destroyAll).
  //   4. Exit cleanly.
  //
  // Kubernetes sends SIGTERM before routing traffic away (terminationGracePeriod).
  // The 10 s force-exit guard ensures the pod does not get stuck.

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`${signal} received — initiating graceful shutdown`);

    // Force exit if shutdown takes longer than 10 seconds.
    const forceExit = setTimeout(() => {
      logger.fatal('Graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, 10_000);
    forceExit.unref();

    // Stop accepting new connections; wait for active ones to finish.
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    }).catch((err: Error) => {
      logger.error('Error closing HTTP server', { message: err.message });
    });

    // Drain all database connection pools.
    await registry.destroyAll().catch((err: unknown) => {
      logger.error('Error destroying DB pools', {
        message: err instanceof Error ? err.message : String(err),
      });
    });

    logger.info('Shutdown complete. Goodbye.');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT',  () => void shutdown('SIGINT'));

  // Log unhandled promise rejections — these are always bugs.
  process.on('unhandledRejection', (reason) => {
    logger.fatal('Unhandled promise rejection', {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack:  reason instanceof Error ? reason.stack  : undefined,
    });
    if (appConfig.app.isProduction) process.exit(1);
  });
}

bootstrap().catch((err: unknown) => {
  console.error('[FATAL] Bootstrap failed:', err);
  process.exit(1);
});
