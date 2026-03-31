/**
 * Database configuration interfaces.
 *
 * These are pure data types — no Knex or pg imports.
 * They define the shape of the config that `DatabaseRegistry` accepts,
 * and the shape that `AppConfig.database` must conform to.
 *
 * ─── Design decisions ─────────────────────────────────────────────────────────
 *
 *   Each domain has its own `IDomainDbConfig` object. In Phase 1 all three
 *   domains typically share the same PostgreSQL instance and differ only by
 *   `schema`. The abstraction already supports pointing each domain to an
 *   independent host, which is the target state for Phase 2 microservices.
 *
 *   Schema isolation (searchPath) means:
 *     - Tables for Trade live in the `trade` schema    → trade.trades
 *     - Tables for Wallet live in the `wallet` schema  → wallet.wallets
 *     - Tables for Payment live in the `payment` schema
 *
 *   This prevents accidental cross-domain JOINs at the database level.
 */

/** Connection pool sizing. */
export interface IPoolConfig {
  /** Minimum number of connections kept alive. Default: 2. */
  min: number;
  /** Maximum number of connections in the pool. Default: 10. */
  max: number;
  /**
   * Milliseconds a connection can sit idle before being destroyed.
   * Default: 30 000 (30 s).
   */
  idleTimeoutMs: number;
  /**
   * Milliseconds to wait for a connection from the pool before throwing.
   * Default: 5 000 (5 s).
   */
  acquireTimeoutMs: number;
}

/** Single-domain database connection config. */
export interface IDomainDbConfig {
  /** Domain identifier — used in logs and health check keys. */
  readonly domain: 'trade' | 'wallet' | 'payment';

  /** PostgreSQL host. */
  readonly host: string;

  /** PostgreSQL port. Default: 5432. */
  readonly port: number;

  /** Database name. */
  readonly database: string;

  /**
   * PostgreSQL schema for this domain.
   * Becomes the Knex `searchPath` so every query runs in the correct schema
   * without needing to prefix table names.
   */
  readonly schema: string;

  /**
   * Database user.
   * Use a least-privilege user per domain in production.
   */
  readonly user: string;

  /**
   * Database password.
   * Never log this field. Redact it in health-check outputs.
   */
  readonly password: string;

  /**
   * Require SSL for this connection.
   * Always true in production. May be false in development/test.
   */
  readonly ssl: boolean;

  readonly pool: IPoolConfig;
}

/**
 * Top-level database configuration passed to `DatabaseRegistry`.
 * Each domain key holds an independent `IDomainDbConfig`.
 */
export interface IDatabaseConfig {
  readonly trade: IDomainDbConfig;
  readonly wallet: IDomainDbConfig;
  readonly payment: IDomainDbConfig;
}

// ─── Default pool config ──────────────────────────────────────────────────────

/** Sensible defaults for the connection pool. Override per environment as needed. */
export const DEFAULT_POOL_CONFIG: IPoolConfig = {
  min: 2,
  max: 10,
  idleTimeoutMs: 30_000,
  acquireTimeoutMs: 5_000,
};
