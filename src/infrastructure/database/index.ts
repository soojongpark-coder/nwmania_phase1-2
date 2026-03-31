/**
 * Database infrastructure barrel.
 *
 * Import from here in DI wiring (app.ts / container.ts).
 * Repository files should import `Knex` directly from the `knex` package —
 * they must NOT depend on anything in this barrel.
 *
 * @example
 * import { DatabaseRegistry } from '@infrastructure/database';
 */
export { DatabaseRegistry } from './connections/DatabaseRegistry';
export { KnexConnection } from './connections/KnexConnection';
export type {
  IDatabaseConfig,
  IDomainDbConfig,
  IPoolConfig,
} from './config/DatabaseConfig';
export { DEFAULT_POOL_CONFIG } from './config/DatabaseConfig';
