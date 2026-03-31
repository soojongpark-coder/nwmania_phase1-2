/**
 * MigrationFlagContext — the dimensional signals used to decide whether a
 * request should be handled by the new platform flow.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During the migration period, the new flow is rolled out incrementally along
 *   one or more dimensions rather than all at once. `MigrationFlagContext`
 *   carries the signals that the migration flag service needs to make that
 *   determination.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. ALL fields are optional.
 *      The caller provides only the signals that are available at evaluation
 *      time. `IMigrationFeatureFlagService` implementations MUST handle absent
 *      fields gracefully — missing signals do not throw; they simply fail to
 *      match any dimensional rule.
 *
 *   2. Scalars only — no domain entities.
 *      The feature-flag infrastructure layer must not import domain models.
 *
 *   3. `correlationId` is for observability only — it has no effect on the
 *      eligibility decision and is never matched against configured rules.
 *
 * ─── Relationship to RoutingContext ───────────────────────────────────────────
 *
 *   `MigrationFlagContext` intentionally mirrors the fields present in
 *   `RoutingContext` (game code, product type, environment) and adds
 *   `sellerId`, which is specific to per-seller migration targeting.
 *
 *   A typical caller builds `MigrationFlagContext` from the inbound request,
 *   evaluates eligibility, and then uses the result to populate the
 *   `RoutingContext.featureFlags` set before calling the routing policy:
 *
 *   @example
 *   const flagCtx: MigrationFlagContext = {
 *     gameCode:    request.gameCode,
 *     sellerId:    request.sellerId,
 *     productType: request.productType,
 *     environment: process.env.NODE_ENV,
 *   };
 *
 *   const { enabled } = migrationFlagService.isNewFlowEnabled(flagCtx);
 *
 *   const routingCtx: RoutingContext = {
 *     ...flagCtx,
 *     featureFlags: enabled ? new Set(['NEW_FLOW_ENABLED']) : new Set(),
 *   };
 *
 *   const decision = routingPolicyService.route(routingCtx);
 */
export interface MigrationFlagContext {
  /**
   * The game identifier for the trade or listing request.
   *
   * Examples: 'MAPLE_STORY', 'LINEAGE', 'LOST_ARK', 'MIR'
   *
   * Matched against `MigrationFeatureFlagConfig.enabledGameCodes`.
   */
  readonly gameCode?: string;

  /**
   * The platform user ID of the seller in this transaction.
   *
   * Examples: 'usr_seller_001', 'seller-abc123'
   *
   * Matched against `MigrationFeatureFlagConfig.enabledSellerIds`.
   * Enables per-seller migration: on-board individual high-volume sellers to
   * the new flow before a broad rollout.
   */
  readonly sellerId?: string;

  /**
   * The category of product being traded.
   *
   * Examples: 'ITEM', 'GOLD', 'ACCOUNT', 'DIAMOND'
   *
   * Matched against `MigrationFeatureFlagConfig.enabledProductTypes`.
   */
  readonly productType?: string;

  /**
   * The runtime environment in which this request is being processed.
   *
   * Examples: 'production', 'staging', 'development', 'test'
   *
   * Matched against `MigrationFeatureFlagConfig.enabledEnvironments`.
   * Typical use: always enable the new flow in non-production environments
   * so developers and CI pipelines exercise the new code paths.
   */
  readonly environment?: string;

  /**
   * Correlation ID for structured logging — propagated into
   * `MigrationFlagDecision` for log correlation. Has no effect on eligibility.
   */
  readonly correlationId?: string;
}
