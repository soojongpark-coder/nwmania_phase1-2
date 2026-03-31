/**
 * MigrationMatchMode — how dimensional rules are combined when evaluating
 * whether a request is eligible for the new platform flow.
 *
 * ─── ANY (default) ────────────────────────────────────────────────────────────
 *
 *   The new flow is enabled if AT LEAST ONE configured dimension matches
 *   the context (OR logic). This is the standard migration rollout strategy:
 *   start with a handful of game codes or sellers and gradually expand.
 *
 *   Example (ANY):
 *     config: { enabledGameCodes: ['MAPLE_STORY'], enabledSellerIds: ['seller-001'] }
 *     context: { gameCode: 'MAPLE_STORY', sellerId: 'seller-002' }
 *     result:  enabled — gameCode matched even though sellerId didn't.
 *
 * ─── ALL ──────────────────────────────────────────────────────────────────────
 *
 *   The new flow is enabled only if ALL configured dimensions match the
 *   context (AND logic). Use this to target a precise intersection —
 *   e.g. a specific seller selling a specific product type.
 *
 *   ALL mode requires every configured dimension to be present in the context.
 *   If the context is missing a field whose dimension is configured, the
 *   decision is `enabled: false`.
 *
 *   Example (ALL):
 *     config: { enabledGameCodes: ['MAPLE_STORY'], enabledSellerIds: ['seller-001'] }
 *     context: { gameCode: 'MAPLE_STORY', sellerId: 'seller-001' }  → enabled
 *     context: { gameCode: 'MAPLE_STORY', sellerId: 'seller-002' }  → disabled
 *     context: { gameCode: 'MAPLE_STORY' }                          → disabled (sellerId absent)
 */
export type MigrationMatchMode = 'ANY' | 'ALL';

/**
 * MigrationFeatureFlagConfig — declarative configuration for
 * `ConfigMigrationFeatureFlagService`.
 *
 * ─── Overview ─────────────────────────────────────────────────────────────────
 *
 *   All fields are optional. An empty or absent config disables the new flow
 *   for all requests (safe default — nothing new until explicitly enabled).
 *
 * ─── Evaluation order (ANY mode) ──────────────────────────────────────────────
 *
 *   1. globallyEnabled  → enabled immediately (bypasses all dimensional rules)
 *   2. game_code        → enabled if context.gameCode is in enabledGameCodes
 *   3. seller_id        → enabled if context.sellerId is in enabledSellerIds
 *   4. product_type     → enabled if context.productType is in enabledProductTypes
 *   5. environment      → enabled if context.environment is in enabledEnvironments
 *
 * ─── Matching ─────────────────────────────────────────────────────────────────
 *
 *   All matching is exact and case-sensitive. Normalise input values (e.g.
 *   toUpperCase for game codes) at the API boundary before building the context.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   When config must be updated at runtime without redeployment:
 *   - Load this config from a database table or remote config service.
 *   - Rebuild `ConfigMigrationFeatureFlagService` on a short TTL (e.g. 1 min).
 *   - The `IMigrationFeatureFlagService` interface and all callers stay unchanged.
 *
 * @example
 * const config: MigrationFeatureFlagConfig = {
 *   enabledGameCodes:    ['MAPLE_STORY', 'LOST_ARK'],
 *   enabledSellerIds:    ['usr_vip_seller_001', 'usr_vip_seller_002'],
 *   enabledProductTypes: ['ITEM', 'GOLD'],
 *   enabledEnvironments: ['test', 'development'],
 * };
 */
export interface MigrationFeatureFlagConfig {
  // ─── Global override ─────────────────────────────────────────────────────────

  /**
   * When `true`, the new flow is immediately enabled for ALL requests,
   * regardless of game code, seller, product type, or environment.
   *
   * This is a global opt-in — useful during the final migration phase when
   * the new platform is fully validated and all traffic should be redirected.
   *
   * Precedence: takes effect before any dimensional rule is evaluated.
   *
   * @default false
   */
  readonly globallyEnabled?: boolean;

  // ─── Dimensional allowlists ───────────────────────────────────────────────────

  /**
   * Game codes for which the new flow is enabled.
   *
   * In ANY mode: the new flow is enabled if context.gameCode is in this list.
   * In ALL mode: context.gameCode must be in this list (and present).
   *
   * An empty or absent array configures no game-code rule (no-op for this
   * dimension). Matching is exact and case-sensitive.
   *
   * Examples: ['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W']
   */
  readonly enabledGameCodes?: ReadonlyArray<string>;

  /**
   * Seller IDs for which the new flow is enabled.
   *
   * Enables targeted seller on-boarding: high-volume or trusted sellers can
   * be migrated to the new flow before a broad rollout, allowing controlled
   * validation without impacting the wider seller base.
   *
   * In ANY mode: the new flow is enabled if context.sellerId is in this list.
   * In ALL mode: context.sellerId must be in this list (and present).
   *
   * Examples: ['usr_seller_001', 'usr_vip_001']
   */
  readonly enabledSellerIds?: ReadonlyArray<string>;

  /**
   * Product types for which the new flow is enabled.
   *
   * Enables per-category rollout: migrate low-risk product categories first
   * (e.g. in-game items) before tackling higher-risk ones (e.g. accounts).
   *
   * In ANY mode: the new flow is enabled if context.productType is in this list.
   * In ALL mode: context.productType must be in this list (and present).
   *
   * Examples: ['ITEM', 'GOLD', 'DIAMOND']
   */
  readonly enabledProductTypes?: ReadonlyArray<string>;

  /**
   * Environments for which the new flow is always enabled.
   *
   * Typical use: enable for 'test' and 'development' so developers and CI
   * pipelines exercise the new code paths without touching production.
   *
   * In ANY mode: the new flow is enabled if context.environment is in this list.
   * In ALL mode: context.environment must be in this list (and present).
   *
   * Examples: ['test', 'development', 'staging']
   */
  readonly enabledEnvironments?: ReadonlyArray<string>;

  // ─── Evaluation strategy ─────────────────────────────────────────────────────

  /**
   * How multiple dimensional rules are combined.
   *
   *   ANY — enabled if any one dimension matches (OR logic). Default.
   *         Use for standard incremental migration rollout.
   *
   *   ALL — enabled only if every configured dimension matches (AND logic).
   *         Use for precise intersection targeting (e.g. specific seller +
   *         specific game + specific product type).
   *
   * `globallyEnabled` always bypasses this setting.
   *
   * @default 'ANY'
   */
  readonly matchMode?: MigrationMatchMode;
}
