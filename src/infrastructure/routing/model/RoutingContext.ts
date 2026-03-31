/**
 * RoutingContext — all the signals available to routing rules at evaluation time.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. ALL fields are optional.
 *      Rules that rely on a missing field MUST return SKIP (no opinion) rather
 *      than throwing. This allows the engine to be invoked with only the signals
 *      that are actually available for a given request type.
 *
 *   2. Feature flags are PRE-RESOLVED by the caller.
 *      `featureFlags` is a `ReadonlySet` of flag names that are currently
 *      enabled. The caller (e.g. a middleware or application service) resolves
 *      flags via IFeatureFlagService before building the context, keeping rules
 *      entirely free of I/O. Rules check membership:
 *        `context.featureFlags?.has('MY_FLAG')`
 *
 *   3. No domain entities — only scalars and primitive collections.
 *      The routing infrastructure layer must not depend on any domain model.
 *      Add new scalar fields rather than importing domain types.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const context: RoutingContext = {
 *   gameCode:      'MAPLE_STORY',
 *   productType:   'ITEM',
 *   featureFlags:  new Set(['NEW_PLATFORM_ROUTING_ENABLED']),
 *   environment:   'production',
 *   correlationId: requestCorrelationId,
 * };
 *
 * const decision = routingPolicyService.route(context);
 */
export interface RoutingContext {
  /**
   * The game identifier for the trade or listing request.
   *
   * Examples: 'MAPLE_STORY', 'LINEAGE', 'LOST_ARK', 'MIR', 'LINEAGE_W'
   *
   * Routing rules that match on game code (e.g. `GameCodeRoutingRule`) return
   * SKIP when this field is absent.
   */
  readonly gameCode?: string;

  /**
   * The category of product being traded.
   *
   * Examples: 'ITEM', 'GOLD', 'ACCOUNT', 'DIAMOND', 'CURRENCY'
   *
   * Routing rules that match on product type (e.g. `ProductTypeRoutingRule`)
   * return SKIP when this field is absent.
   */
  readonly productType?: string;

  /**
   * Set of feature flag names that are currently ENABLED.
   *
   * Populated by the caller from `IFeatureFlagService` before the routing
   * call. `FeatureFlagRoutingRule` checks `featureFlags.has(flagName)`.
   *
   * `undefined` means "no flags were resolved"; an empty Set means "all flags
   * are disabled". Both cases cause `FeatureFlagRoutingRule` to return SKIP.
   */
  readonly featureFlags?: ReadonlySet<string>;

  /**
   * Runtime environment identifier.
   *
   * Examples: 'production', 'staging', 'development', 'test'
   *
   * `EnvironmentRoutingRule` uses this to force routing for specific
   * environments (e.g. route all 'test' and 'development' traffic to the
   * new platform regardless of game code).
   */
  readonly environment?: string;

  /**
   * Optional caller user ID.
   *
   * Reserved for Phase 2 per-user rollout rules (percentage-based routing,
   * user allowlists). Rules MUST return SKIP if this field is absent rather
   * than throwing.
   */
  readonly userId?: string;

  /**
   * Correlation ID for observability — propagated into `RoutingDecision` for
   * log correlation. Has no effect on routing logic.
   */
  readonly correlationId?: string;
}
