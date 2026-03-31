import { RoutingTarget } from './enums/RoutingTarget.enum';

/**
 * RoutingPolicyConfig — declarative configuration for `StaticRoutingPolicyService`.
 *
 * ─── Overview ─────────────────────────────────────────────────────────────────
 *
 *   All fields are optional. Only populate the fields relevant to your routing
 *   requirements; omitted fields produce no rules. An entirely empty config is
 *   valid and routes all traffic to `defaultTarget` (LEGACY_PLATFORM).
 *
 * ─── Rule priority order ──────────────────────────────────────────────────────
 *
 *   `StaticRoutingPolicyService` builds rules in this fixed priority order:
 *
 *     0. rollbackSwitches         ← highest priority (safe-fail gates)
 *     1. newPlatformEnvironments  ← environment overrides
 *     2. legacyEnvironments
 *     3. newPlatformFeatureFlags  ← platform-wide toggle
 *     4. legacyFeatureFlags
 *     5. newPlatformGameCodes     ← per-game routing
 *     6. legacyGameCodes
 *     7. newPlatformProductTypes  ← per-product-type routing
 *     8. legacyProductTypes       ← lowest priority
 *
 *   The first rule to fire wins. If no rule matches, `defaultTarget` is used.
 *
 * ─── Matching ─────────────────────────────────────────────────────────────────
 *
 *   All matching is exact and case-sensitive. Normalise values (e.g. toUpperCase)
 *   at the API boundary before building the `RoutingContext`.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   When routing rules need runtime updates without redeployment:
 *   - Load this config from a database or remote config service.
 *   - Replace `StaticRoutingPolicyService` with a `DynamicRoutingPolicyService`
 *     that reloads the config on a TTL or via a push notification.
 *   - The `IRoutingPolicyService` interface and all callers remain unchanged.
 *
 * @example
 * const config: RoutingPolicyConfig = {
 *   // Safe-fail gate: new-platform routing only allowed when flag is present.
 *   rollbackSwitches:        ['NEW_PLATFORM_ACTIVE'],
 *   newPlatformEnvironments: ['test', 'development'],
 *   newPlatformFeatureFlags: ['NEW_PLATFORM_ROUTING_ENABLED'],
 *   newPlatformGameCodes:    ['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W'],
 *   newPlatformProductTypes: ['ITEM', 'GOLD'],
 *   defaultTarget:           RoutingTarget.LEGACY_PLATFORM,
 * };
 */
export interface RoutingPolicyConfig {
  // ─── Rollback switches (priority 0 — evaluated before all other rules) ───────

  /**
   * Names of feature flags that act as rollback switches.
   *
   * ─── Semantics ─────────────────────────────────────────────────────────────
   *
   *   Each name is registered as a `RollbackSwitchRule` and evaluated BEFORE
   *   every other rule (environment, feature flag, game code, product type).
   *
   *   A rollback switch fires — forcing all traffic to LEGACY_PLATFORM — when
   *   the named flag is ABSENT from `RoutingContext.featureFlags`.  The flag
   *   must be explicitly present (enabled) for the switch to remain dormant
   *   and allow normal routing to proceed.
   *
   * ─── Safe-fail guarantee ───────────────────────────────────────────────────
   *
   *   If the caller cannot resolve feature flags (passes `featureFlags: undefined`)
   *   every rollback switch fires and all traffic returns to legacy. This means
   *   a flag-service outage or a misconfigured context defaults to the known-good
   *   legacy platform rather than routing blindly to the new platform.
   *
   * ─── Multiple switches ─────────────────────────────────────────────────────
   *
   *   Each name in the array produces an independent `RollbackSwitchRule`.
   *   Rules are evaluated in array order; the FIRST switch whose flag is absent
   *   wins. Use multiple switches when different teams or game codes need
   *   independent rollback controls.
   *
   * ─── Contrast with legacyFeatureFlags ─────────────────────────────────────
   *
   *   `legacyFeatureFlags` — flag must be turned ON to trigger a rollback.
   *                          (Active killswitch — operator enables the flag)
   *
   *   `rollbackSwitches`   — flag must be kept ON to allow new-platform routing.
   *                          (Passive gate — routing stops when flag is cleared)
   *
   * @example
   * // Single global gate:
   * rollbackSwitches: ['NEW_PLATFORM_ACTIVE']
   *
   * // Independent per-game gates:
   * rollbackSwitches: ['MAPLE_STORY_MIGRATION_CLEARED', 'LOST_ARK_MIGRATION_CLEARED']
   */
  readonly rollbackSwitches?: ReadonlyArray<string>;

  // ─── Environment overrides (priority 1–2) ───────────────────────────────────

  /**
   * Environments that are always routed to the new platform, regardless of
   * game code, product type, or feature flags.
   *
   * Typical values: ['test', 'development', 'staging']
   */
  readonly newPlatformEnvironments?: ReadonlyArray<string>;

  /**
   * Environments that are always routed to the legacy platform.
   *
   * Use as a production kill-switch during a rollback:
   *   legacyEnvironments: ['production']
   *
   * Note: if the same environment appears in both `newPlatformEnvironments`
   * and `legacyEnvironments`, the new-platform rule fires first (it has higher
   * priority in the build order).
   */
  readonly legacyEnvironments?: ReadonlyArray<string>;

  // ─── Feature flag overrides (priority 3–4) ──────────────────────────────────

  /**
   * Feature flag names whose presence (flag enabled) routes traffic to the
   * new platform. Evaluated against `RoutingContext.featureFlags`.
   *
   * Multiple flags produce multiple `FeatureFlagRoutingRule` instances; each
   * is checked independently and the first to match wins.
   *
   * Example: ['NEW_PLATFORM_ROUTING_ENABLED', 'MAPLE_ROUTING_BETA']
   */
  readonly newPlatformFeatureFlags?: ReadonlyArray<string>;

  /**
   * Feature flag names whose presence routes traffic BACK to the legacy
   * platform. Useful as a dynamic kill-switch without requiring an environment
   * change.
   *
   * Example: ['ROUTING_FORCE_LEGACY']
   */
  readonly legacyFeatureFlags?: ReadonlyArray<string>;

  // ─── Game code routing (priority 5–6) ───────────────────────────────────────

  /**
   * Game codes that should be routed to the new platform.
   *
   * Example: ['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W']
   */
  readonly newPlatformGameCodes?: ReadonlyArray<string>;

  /**
   * Game codes that should be explicitly routed to the legacy platform.
   *
   * Useful when the default target is NEW_PLATFORM but specific games are
   * not yet migrated.
   *
   * Example: ['MIR', 'LINEAGE']
   */
  readonly legacyGameCodes?: ReadonlyArray<string>;

  // ─── Product type routing (priority 7–8) ────────────────────────────────────

  /**
   * Product types that should be routed to the new platform.
   *
   * Applies across all game codes — use game code rules first if you need
   * per-game granularity.
   *
   * Example: ['ITEM', 'GOLD']
   */
  readonly newPlatformProductTypes?: ReadonlyArray<string>;

  /**
   * Product types that should be explicitly routed to the legacy platform.
   *
   * Example: ['ACCOUNT', 'POWER_LEVELING']
   */
  readonly legacyProductTypes?: ReadonlyArray<string>;

  // ─── Default ────────────────────────────────────────────────────────────────

  /**
   * The platform to use when no rule matches.
   *
   * @default RoutingTarget.LEGACY_PLATFORM
   *
   * During migration, LEGACY_PLATFORM is the safe default — un-migrated
   * traffic that doesn't match any explicit rule stays on the known-good
   * legacy system. Flip to NEW_PLATFORM only when the new platform handles
   * all traffic categories not explicitly pinned to legacy.
   */
  readonly defaultTarget?: RoutingTarget;
}
