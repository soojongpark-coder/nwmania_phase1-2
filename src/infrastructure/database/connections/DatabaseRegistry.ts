import { Knex } from 'knex';
import { IDatabaseConfig } from '../config/DatabaseConfig';
import { KnexConnection } from './KnexConnection';
import { ComponentHealth } from '../../health/HealthService';
import { logger } from '../../logging/Logger';

/**
 * Database registry — single source of all domain database connections.
 *
 * Created once at application startup and held for the lifetime of the process.
 * Provides a `Knex` instance per domain for injection into repositories.
 *
 * ─── Domain isolation ─────────────────────────────────────────────────────────
 *
 *   Each domain gets its own connection pool and Knex instance. This means:
 *
 *   - Pool exhaustion in one domain does NOT block another domain.
 *   - Each pool connects to its own schema (`trade`, `wallet`, `payment`).
 *   - In Phase 2+, each domain's config can point to a different host entirely,
 *     making microservice extraction a config change, not a code change.
 *
 * ─── Usage in DI wiring ───────────────────────────────────────────────────────
 *
 *   // In app.ts (or a DI container):
 *   const registry = new DatabaseRegistry(appConfig.database);
 *
 *   // Pass the Knex instance — not the registry itself — to repositories:
 *   const tradeRepo  = new TradeRepository(registry.forDomain('trade'));
 *   const walletRepo = new WalletRepository(registry.forDomain('wallet'));
 *
 * ─── Health checks ────────────────────────────────────────────────────────────
 *
 *   // Register with HealthService so /health/ready reflects DB status:
 *   healthService.registerCheck('db.trade',   () => registry.healthCheck('trade'));
 *   healthService.registerCheck('db.wallet',  () => registry.healthCheck('wallet'));
 *   healthService.registerCheck('db.payment', () => registry.healthCheck('payment'));
 *
 * ─── Graceful shutdown ────────────────────────────────────────────────────────
 *
 *   process.on('SIGTERM', async () => {
 *     await registry.destroyAll();
 *   });
 */
export class DatabaseRegistry {
  private readonly _connections: Map<string, KnexConnection> = new Map();

  constructor(config: IDatabaseConfig) {
    // Initialise one pool per domain in declaration order.
    // Failures here are fatal — the app cannot serve requests without a DB.
    this._connections.set('trade',   new KnexConnection(config.trade));
    this._connections.set('wallet',  new KnexConnection(config.wallet));
    this._connections.set('payment', new KnexConnection(config.payment));

    logger.info('DatabaseRegistry initialised', {
      domains: Array.from(this._connections.keys()),
    });
  }

  /**
   * Returns the Knex instance for the given domain.
   *
   * This is what you pass into repository constructors — the raw Knex
   * instance, not the wrapper. Repositories only depend on `Knex`.
   *
   * @example
   * const tradeRepo = new TradeRepository(registry.forDomain('trade'));
   *
   * @throws Error if the domain is not registered.
   */
  forDomain(domain: 'trade' | 'wallet' | 'payment'): Knex {
    const conn = this._connections.get(domain);
    if (!conn) {
      throw new Error(
        `DatabaseRegistry: no connection registered for domain "${domain}".`,
      );
    }
    return conn.knex;
  }

  /**
   * Run the health check for a single domain connection.
   *
   * Designed to be passed directly to `HealthService.registerCheck`:
   *
   * @example
   * healthService.registerCheck('db.trade', () => registry.healthCheck('trade'));
   */
  async healthCheck(
    domain: 'trade' | 'wallet' | 'payment',
  ): Promise<ComponentHealth> {
    const conn = this._connections.get(domain);
    if (!conn) {
      return {
        status: 'unavailable',
        detail: `No connection registered for domain "${domain}".`,
      };
    }
    return conn.healthCheck();
  }

  /**
   * Run health checks for all domains simultaneously.
   * Returns a map of domain → ComponentHealth.
   *
   * @example
   * const statuses = await registry.healthCheckAll();
   * // { trade: { status: 'ok' }, wallet: { status: 'ok' }, payment: { status: 'unavailable', detail: '...' } }
   */
  async healthCheckAll(): Promise<Record<string, ComponentHealth>> {
    const entries = await Promise.all(
      Array.from(this._connections.entries()).map(async ([domain, conn]) => {
        const health = await conn.healthCheck();
        return [domain, health] as const;
      }),
    );
    return Object.fromEntries(entries);
  }

  /**
   * Drain and destroy all connection pools.
   *
   * Must be called during graceful shutdown (SIGTERM/SIGINT handler).
   * Safe to call multiple times — subsequent calls are no-ops per pool.
   *
   * @example
   * process.on('SIGTERM', async () => {
   *   await registry.destroyAll();
   *   process.exit(0);
   * });
   */
  async destroyAll(): Promise<void> {
    await Promise.all(
      Array.from(this._connections.values()).map((conn) => conn.destroy()),
    );
    logger.info('All database connection pools destroyed');
  }
}
