import knex, { Knex } from 'knex';
import { IDomainDbConfig } from '../config/DatabaseConfig';
import { ComponentHealth } from '../../health/HealthService';
import { logger } from '../../logging/Logger';

/**
 * Single-domain database connection wrapper.
 *
 * Wraps one Knex instance and owns the lifecycle of its connection pool.
 * One `KnexConnection` instance is created per domain and held by
 * `DatabaseRegistry` for the lifetime of the process.
 *
 * ─── What repositories receive ────────────────────────────────────────────────
 *
 *   Repositories do not depend on this class. They receive a plain `Knex`
 *   instance via their constructor. This decouples repository code from the
 *   infrastructure wrapper and makes unit testing straightforward.
 *
 *   // In a repository constructor:
 *   constructor(private readonly _db: Knex) {}
 *
 *   // Usage:
 *   const rows = await this._db('trades').where({ id }).first();
 *
 * ─── Schema isolation ─────────────────────────────────────────────────────────
 *
 *   The Knex instance is configured with `searchPath` set to the domain
 *   schema. All queries issued through this instance target that schema
 *   automatically — no need to prefix table names with the schema name.
 *
 *   // Will query trade.trades (not public.trades):
 *   await this._db('trades').select('*');
 *
 * ─── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *   Created at startup by `DatabaseRegistry`.
 *   Destroyed via `destroy()` during graceful shutdown (SIGTERM handler).
 */
export class KnexConnection {
  private readonly _knex: Knex;
  private readonly _domain: string;
  private _isDestroyed = false;

  constructor(config: IDomainDbConfig) {
    this._domain = config.domain;

    this._knex = knex({
      client: 'pg',
      connection: {
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.user,
        password: config.password,
        ssl: config.ssl ? { rejectUnauthorized: true } : false,
      },
      // searchPath scopes all queries to the domain schema.
      // This is the primary mechanism for schema isolation in Phase 1.
      searchPath: [config.schema, 'public'],
      pool: {
        min: config.pool.min,
        max: config.pool.max,
        idleTimeoutMillis: config.pool.idleTimeoutMs,
        acquireTimeoutMillis: config.pool.acquireTimeoutMs,
        // Log pool events in debug mode for connection troubleshooting.
        afterCreate: (conn: { query: (sql: string, cb: (err: Error | null) => void) => void }, done: (err: Error | null, conn: unknown) => void) => {
          logger
            .child({ domain: config.domain, db: config.database })
            .debug('DB connection acquired from pool');
          done(null, conn);
        },
      },
      // Knex debug mode prints every SQL statement — only enable in trace-level logging.
      debug: false,
    });

    logger
      .child({ domain: config.domain })
      .info('DB connection pool created', {
        host: config.host,
        port: config.port,
        database: config.database,
        schema: config.schema,
        poolMin: config.pool.min,
        poolMax: config.pool.max,
        // Never log password.
      });
  }

  /**
   * The underlying Knex query builder instance.
   *
   * Pass this to repository constructors. Do NOT pass the `KnexConnection`
   * wrapper itself — repositories should depend only on `Knex`.
   *
   * @example
   * // In DatabaseRegistry or app.ts DI wiring:
   * const tradeRepo = new TradeRepository(registry.trade.knex);
   */
  get knex(): Knex {
    if (this._isDestroyed) {
      throw new Error(
        `[${this._domain}] Attempted to use a destroyed database connection.`,
      );
    }
    return this._knex;
  }

  /**
   * Verify the connection is alive by running a lightweight query.
   * Used by the HealthService readiness check.
   *
   * Resolves to `{ status: 'ok' }` on success.
   * Resolves to `{ status: 'unavailable', detail: <error message> }` on failure.
   * Never rejects — errors are caught and returned as degraded/unavailable health.
   */
  async healthCheck(): Promise<ComponentHealth> {
    if (this._isDestroyed) {
      return { status: 'unavailable', detail: 'Connection pool has been destroyed.' };
    }
    try {
      await this._knex.raw('SELECT 1');
      return { status: 'ok' };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger
        .child({ domain: this._domain })
        .error('DB health check failed', { detail });
      return { status: 'unavailable', detail };
    }
  }

  /**
   * Drain and destroy the connection pool.
   *
   * Called during graceful shutdown. After this, `knex` getter throws.
   * Safe to call multiple times — subsequent calls are no-ops.
   */
  async destroy(): Promise<void> {
    if (this._isDestroyed) return;
    this._isDestroyed = true;
    await this._knex.destroy();
    logger
      .child({ domain: this._domain })
      .info('DB connection pool destroyed');
  }
}
