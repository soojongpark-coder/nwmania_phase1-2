import express, { Application } from 'express';
import { requestContext } from './infrastructure/http/middleware/requestLogger';
import { errorHandler } from './infrastructure/http/middleware/errorHandler';
import { createRootRouter } from './infrastructure/http/router';
import { HealthController } from './infrastructure/health/HealthController';
import { HealthService } from './infrastructure/health/HealthService';
import { EnvFeatureFlagService } from './infrastructure/feature-flags/EnvFeatureFlagService';
import { DatabaseRegistry } from './infrastructure/database/connections/DatabaseRegistry';
import { appConfig } from './infrastructure/config/AppConfig';
import { AppContainer, InMemoryContainer } from './infrastructure/container/AppContainer';

/**
 * Application factory.
 *
 * Wires together Express, middleware, services, and the full dependency graph.
 * Returns both the Express `Application` and the `DatabaseRegistry` so that
 * `main.ts` can call `registry.destroyAll()` during graceful shutdown.
 * Also returns the `AppContainer` so integration tests can seed repositories
 * directly (e.g. fund a wallet before calling the API).
 *
 * ─── Extension ────────────────────────────────────────────────────────────────
 *
 *   Pass a pre-built `AppContainer` to override the default InMemoryContainer.
 *   Integration tests always pass their own container so they can seed state.
 *   Production code uses the default.
 *
 *   Phase 2: replace `InMemoryContainer` with a `KnexContainer` that uses
 *   real database connections from `registry.forDomain()`.
 */
export interface AppInstance {
  app: Application;
  registry: DatabaseRegistry;
  container: AppContainer;
}

export function createApp(container?: AppContainer): AppInstance {
  const expressApp = express();

  // ─── Built-in middleware ───────────────────────────────────────────────────
  expressApp.use(express.json({ limit: '1mb' }));
  expressApp.use(express.urlencoded({ extended: true }));

  // ─── Request context + logging ────────────────────────────────────────────
  // Must be first — seeds AsyncLocalStorage so all downstream code can read
  // correlationId / requestId without threading it through signatures.
  expressApp.use(requestContext);

  // ─── Infrastructure services ──────────────────────────────────────────────
  const registry = new DatabaseRegistry(appConfig.database);
  const featureFlagService = new EnvFeatureFlagService(appConfig);  // eslint-disable-line @typescript-eslint/no-unused-vars

  // ─── Health service ───────────────────────────────────────────────────────
  const healthService = new HealthService();
  healthService.registerCheck('db.trade',   () => registry.healthCheck('trade'));
  healthService.registerCheck('db.wallet',  () => registry.healthCheck('wallet'));
  healthService.registerCheck('db.payment', () => registry.healthCheck('payment'));
  const healthController = new HealthController(healthService);

  // ─── Dependency container ─────────────────────────────────────────────────
  //
  // Phase 1: InMemoryContainer — all in-memory repositories, no DB required.
  // Phase 2: KnexContainer     — Knex-backed repos using registry.forDomain().
  //
  // Integration tests pass their own InMemoryContainer so they can inspect
  // and seed state without going through the HTTP layer.
  const resolvedContainer = container ?? new InMemoryContainer();

  // ─── Routes ───────────────────────────────────────────────────────────────
  expressApp.use(createRootRouter(healthController, resolvedContainer));

  // ─── 404 handler (after all routes) ───────────────────────────────────────
  expressApp.use((_req, res) => {
    res.status(404).json({
      success: false,
      data: null,
      error: { code: 'NOT_FOUND', message: 'The requested endpoint does not exist.' },
    });
  });

  // ─── Global error handler (must be last) ──────────────────────────────────
  expressApp.use(errorHandler);

  return { app: expressApp, registry, container: resolvedContainer };
}
