/**
 * MigrationContext — all available signals for migration rule evaluation.
 *
 * All fields are optional. Rules check only the fields they care about
 * and SKIP when a required field is absent.
 */
export interface MigrationContext {
  /** Game code (e.g. 'maplestory', 'lineage_m'). */
  readonly gameCode?: string;

  /** Product type (e.g. 'GAME_ACCOUNT', 'GAME_ITEM'). */
  readonly productType?: string;

  /** User ID — for cohort-based routing. */
  readonly userId?: string;

  /** User cohort tag (e.g. 'beta_tester', 'power_seller', 'new_user'). */
  readonly userCohort?: string;

  /** Environment name (e.g. 'production', 'staging', 'canary'). */
  readonly environment?: string;

  /** Pre-resolved feature flags active for this request. */
  readonly featureFlags?: ReadonlySet<string>;

  /** Percentage rollout seed (0–99). Typically hash(userId) % 100. */
  readonly rolloutPercentileSeed?: number;

  /** ISO 8601 timestamp for time-based rules. */
  readonly evaluatedAt?: string;

  /** Correlation ID for tracing. */
  readonly correlationId?: string;
}
