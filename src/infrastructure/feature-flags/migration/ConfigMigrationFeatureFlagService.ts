import { IMigrationFeatureFlagService }  from './IMigrationFeatureFlagService';
import { MigrationFlagContext }           from './MigrationFlagContext';
import { MigrationFlagDecision,
         MigrationMatchedDimension }      from './MigrationFlagDecision';
import { MigrationFeatureFlagConfig,
         MigrationMatchMode }             from './MigrationFeatureFlagConfig';

/**
 * ConfigMigrationFeatureFlagService — pure, config-driven migration flag evaluation.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 implementation of `IMigrationFeatureFlagService`. All eligibility
 *   decisions are made in-memory from `MigrationFeatureFlagConfig` — no
 *   database, no HTTP calls, no file system access. The service is safe to
 *   construct once and share across all requests in a single-process Node.js app.
 *
 * ─── Evaluation modes ─────────────────────────────────────────────────────────
 *
 *   ANY mode (default — OR logic):
 *     The new flow is enabled if at least one configured dimension matches.
 *     Dimensions are checked in this order: GAME_CODE → SELLER_ID →
 *     PRODUCT_TYPE → ENVIRONMENT. The first match short-circuits evaluation.
 *
 *   ALL mode (AND logic):
 *     Every configured dimension (non-empty allowlist) must match AND be
 *     present in the context. A single mismatch or absent field disables the
 *     new flow. `matchedDimension` reports the first configured dimension
 *     when all pass.
 *
 * ─── Global override ──────────────────────────────────────────────────────────
 *
 *   If `config.globallyEnabled` is `true`, the service returns `enabled: true`
 *   for ALL requests before evaluating any dimensional rule. This bypasses
 *   `matchMode` entirely — use as a fast global opt-in for the final migration
 *   phase.
 *
 * ─── Safe defaults ────────────────────────────────────────────────────────────
 *
 *   An empty or absent `MigrationFeatureFlagConfig` disables the new flow for
 *   all requests. The new platform is never used accidentally — it must be
 *   explicitly enabled via config.
 *
 * ─── Thread safety ────────────────────────────────────────────────────────────
 *
 *   All internal state is built once in the constructor (Set instances from
 *   arrays) and never mutated afterwards. Safe for concurrent use.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   To support runtime config updates without redeployment, replace this class
 *   with a `DbMigrationFeatureFlagService` that polls a database table or
 *   subscribes to a config push notification. The interface and callers are
 *   unchanged.
 *
 * @example
 * const service = new ConfigMigrationFeatureFlagService({
 *   enabledGameCodes:    ['MAPLE_STORY', 'LOST_ARK'],
 *   enabledSellerIds:    ['usr_vip_001'],
 *   enabledProductTypes: ['ITEM', 'GOLD'],
 *   enabledEnvironments: ['test', 'development'],
 * });
 *
 * const decision = service.isNewFlowEnabled({ gameCode: 'MAPLE_STORY', sellerId: 'usr_123' });
 * // { enabled: true, reason: "...", matchedDimension: 'GAME_CODE' }
 */
export class ConfigMigrationFeatureFlagService implements IMigrationFeatureFlagService {
  private readonly _mode:                MigrationMatchMode;
  private readonly _globallyEnabled:     boolean;
  private readonly _enabledGameCodes:    ReadonlySet<string>;
  private readonly _enabledSellerIds:    ReadonlySet<string>;
  private readonly _enabledProductTypes: ReadonlySet<string>;
  private readonly _enabledEnvironments: ReadonlySet<string>;

  constructor(config: MigrationFeatureFlagConfig = {}) {
    this._mode                = config.matchMode      ?? 'ANY';
    this._globallyEnabled     = config.globallyEnabled ?? false;
    this._enabledGameCodes    = new Set(config.enabledGameCodes    ?? []);
    this._enabledSellerIds    = new Set(config.enabledSellerIds    ?? []);
    this._enabledProductTypes = new Set(config.enabledProductTypes ?? []);
    this._enabledEnvironments = new Set(config.enabledEnvironments ?? []);
  }

  // ─── IMigrationFeatureFlagService ───────────────────────────────────────────

  isNewFlowEnabled(context: MigrationFlagContext): MigrationFlagDecision {
    // ── Global override ───────────────────────────────────────────────────────
    //
    // Checked first — bypasses match mode and all dimensional rules. Use only
    // when the new platform is fully validated and all traffic should migrate.
    if (this._globallyEnabled) {
      return {
        enabled:          true,
        reason:           'New flow is globally enabled — all requests are eligible',
        matchedDimension: 'GLOBAL',
      };
    }

    return this._mode === 'ALL'
      ? this._evaluateAll(context)
      : this._evaluateAny(context);
  }

  // ─── ANY mode (OR logic) ────────────────────────────────────────────────────

  /**
   * Returns `enabled: true` as soon as the FIRST configured dimension matches.
   * Dimensions are evaluated in priority order: GAME_CODE, SELLER_ID,
   * PRODUCT_TYPE, ENVIRONMENT.
   */
  private _evaluateAny(context: MigrationFlagContext): MigrationFlagDecision {
    if (context.gameCode && this._enabledGameCodes.has(context.gameCode)) {
      return this._enabled(
        'GAME_CODE',
        `New flow enabled: game code '${context.gameCode}' is in the migration allowlist`,
      );
    }

    if (context.sellerId && this._enabledSellerIds.has(context.sellerId)) {
      return this._enabled(
        'SELLER_ID',
        `New flow enabled: seller '${context.sellerId}' is in the migration allowlist`,
      );
    }

    if (context.productType && this._enabledProductTypes.has(context.productType)) {
      return this._enabled(
        'PRODUCT_TYPE',
        `New flow enabled: product type '${context.productType}' is in the migration allowlist`,
      );
    }

    if (context.environment && this._enabledEnvironments.has(context.environment)) {
      return this._enabled(
        'ENVIRONMENT',
        `New flow enabled: environment '${context.environment}' is in the migration allowlist`,
      );
    }

    return this._disabled(
      'No configured dimension matched the request context; new flow is disabled',
    );
  }

  // ─── ALL mode (AND logic) ───────────────────────────────────────────────────

  /**
   * Returns `enabled: true` only when EVERY configured dimension matches.
   *
   * Dimensions with empty allowlists are not checked. If no dimensions are
   * configured, returns `enabled: false` (same safe default as ANY with no
   * matches).
   *
   * A context field is "required" when its corresponding allowlist is non-empty.
   * If a required field is absent from the context, the decision is disabled.
   */
  private _evaluateAll(context: MigrationFlagContext): MigrationFlagDecision {
    type DimensionCheck = {
      readonly dimension:    MigrationMatchedDimension;
      readonly contextValue: string | undefined;
      readonly set:          ReadonlySet<string>;
    };

    // Collect only the dimensions that have configured allowlists.
    const checks: DimensionCheck[] = [];

    if (this._enabledGameCodes.size > 0) {
      checks.push({
        dimension:    'GAME_CODE',
        contextValue: context.gameCode,
        set:          this._enabledGameCodes,
      });
    }

    if (this._enabledSellerIds.size > 0) {
      checks.push({
        dimension:    'SELLER_ID',
        contextValue: context.sellerId,
        set:          this._enabledSellerIds,
      });
    }

    if (this._enabledProductTypes.size > 0) {
      checks.push({
        dimension:    'PRODUCT_TYPE',
        contextValue: context.productType,
        set:          this._enabledProductTypes,
      });
    }

    if (this._enabledEnvironments.size > 0) {
      checks.push({
        dimension:    'ENVIRONMENT',
        contextValue: context.environment,
        set:          this._enabledEnvironments,
      });
    }

    // No dimensional rules configured at all → disabled.
    if (checks.length === 0) {
      return this._disabled(
        'ALL mode: no dimensional rules are configured; new flow is disabled',
      );
    }

    // Every configured dimension must match.
    for (const { dimension, contextValue, set } of checks) {
      if (!contextValue) {
        return this._disabled(
          `ALL mode: '${dimension}' is required (configured) but was absent from the context`,
        );
      }
      if (!set.has(contextValue)) {
        return this._disabled(
          `ALL mode: '${dimension}' value '${contextValue}' is not in the configured allowlist`,
        );
      }
    }

    // All checks passed.
    return this._enabled(
      checks[0].dimension,
      `ALL mode: all ${checks.length} configured dimension(s) matched`,
    );
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private _enabled(
    matchedDimension: MigrationMatchedDimension,
    reason:           string,
  ): MigrationFlagDecision {
    return { enabled: true, reason, matchedDimension };
  }

  private _disabled(reason: string): MigrationFlagDecision {
    return { enabled: false, reason };
  }
}
