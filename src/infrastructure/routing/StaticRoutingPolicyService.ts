import { IRoutingPolicyService }  from './IRoutingPolicyService';
import { RoutingContext }          from './model/RoutingContext';
import { RoutingDecision }         from './model/RoutingDecision';
import { RoutingPolicyConfig }     from './RoutingPolicyConfig';
import { RoutingPolicyEngine }     from './engine/RoutingPolicyEngine';
import { IRoutingRule }            from './rules/IRoutingRule';
import { RollbackSwitchRule }      from './rules/RollbackSwitchRule';
import { EnvironmentRoutingRule }  from './rules/EnvironmentRoutingRule';
import { FeatureFlagRoutingRule }  from './rules/FeatureFlagRoutingRule';
import { GameCodeRoutingRule }     from './rules/GameCodeRoutingRule';
import { ProductTypeRoutingRule }  from './rules/ProductTypeRoutingRule';
import { RoutingTarget }           from './enums/RoutingTarget.enum';

/**
 * StaticRoutingPolicyService — config-driven platform routing, no external dependencies.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 implementation of `IRoutingPolicyService`. All routing decisions
 *   are made in-memory using a fixed rule list built from `RoutingPolicyConfig`
 *   at construction time. No database, no HTTP calls, no file system access.
 *
 * ─── How it works ─────────────────────────────────────────────────────────────
 *
 *   The constructor translates `RoutingPolicyConfig` into an ordered list of
 *   `IRoutingRule` instances and hands them to `RoutingPolicyEngine`. On each
 *   `route()` call the engine evaluates the rules in priority order and returns
 *   the first decisive result.
 *
 * ─── Rule priority order ──────────────────────────────────────────────────────
 *
 *   Rules are built and registered in this fixed priority:
 *
 *     0. RollbackSwitchRule     (rollbackSwitches)         ← highest priority
 *     1. EnvironmentRoutingRule (newPlatformEnvironments)
 *     2. EnvironmentRoutingRule (legacyEnvironments)
 *     3. FeatureFlagRoutingRule (newPlatformFeatureFlags)  ← one per flag name
 *     4. FeatureFlagRoutingRule (legacyFeatureFlags)
 *     5. GameCodeRoutingRule    (newPlatformGameCodes)
 *     6. GameCodeRoutingRule    (legacyGameCodes)
 *     7. ProductTypeRoutingRule (newPlatformProductTypes)
 *     8. ProductTypeRoutingRule (legacyProductTypes)       ← lowest priority
 *
 *   If no rule fires, the decision falls back to `config.defaultTarget`
 *   (LEGACY_PLATFORM unless overridden).
 *
 * ─── Thread safety ────────────────────────────────────────────────────────────
 *
 *   `route()` is purely synchronous and stateless after construction. The
 *   instance is safe to share across requests in a single-process Node.js app.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   When routing rules need live updates without redeployment, replace this
 *   class with a `DynamicRoutingPolicyService` that periodically reloads the
 *   config from a database or remote config service. The `IRoutingPolicyService`
 *   interface and all callers need no changes.
 *
 * @example
 * const routingService = new StaticRoutingPolicyService({
 *   newPlatformEnvironments: ['test', 'development'],
 *   newPlatformFeatureFlags: ['NEW_PLATFORM_ROUTING_ENABLED'],
 *   newPlatformGameCodes:    ['MAPLE_STORY', 'LOST_ARK'],
 *   newPlatformProductTypes: ['ITEM', 'GOLD'],
 * });
 *
 * const decision = routingService.route({
 *   gameCode:    'MAPLE_STORY',
 *   environment: 'production',
 * });
 * // → { target: NEW_PLATFORM, ruleId: 'game-code-routing', isDefault: false, reason: '...' }
 */
export class StaticRoutingPolicyService implements IRoutingPolicyService {
  private readonly _engine: RoutingPolicyEngine;

  constructor(config: RoutingPolicyConfig = {}) {
    const rules         = this._buildRules(config);
    const defaultTarget = config.defaultTarget ?? RoutingTarget.LEGACY_PLATFORM;
    this._engine        = new RoutingPolicyEngine(rules, defaultTarget);
  }

  // ─── IRoutingPolicyService ──────────────────────────────────────────────────

  route(context: RoutingContext): RoutingDecision {
    return this._engine.evaluate(context);
  }

  // ─── Private: rule wiring ───────────────────────────────────────────────────

  /**
   * Translate `RoutingPolicyConfig` into an ordered `IRoutingRule[]`.
   *
   * Empty arrays / undefined config fields produce no rules. The resulting
   * list is passed directly to `RoutingPolicyEngine`; priority is determined
   * by position.
   */
  private _buildRules(config: RoutingPolicyConfig): IRoutingRule[] {
    const rules: IRoutingRule[] = [];

    // ── Priority 0: Rollback switches ─────────────────────────────────────────
    //
    // Evaluated BEFORE all other rule types. Each rollback switch forces traffic
    // to LEGACY_PLATFORM when its named flag is absent from the context. This is
    // the safe-fail gate: new-platform routing only proceeds when the operator
    // has explicitly enabled the switch flag. Clearing the flag (or failing to
    // resolve flags) returns all traffic to legacy automatically.

    for (const flagName of config.rollbackSwitches ?? []) {
      rules.push(new RollbackSwitchRule(flagName));
    }

    // ── Priority 1: Environment overrides ────────────────────────────────────
    //
    // Register BEFORE all other rule types so that a forced-new-platform or
    // forced-legacy environment cannot be overridden by a game code or feature
    // flag rule.

    if (config.newPlatformEnvironments?.length) {
      rules.push(new EnvironmentRoutingRule(
        new Set(config.newPlatformEnvironments),
        RoutingTarget.NEW_PLATFORM,
      ));
    }

    if (config.legacyEnvironments?.length) {
      rules.push(new EnvironmentRoutingRule(
        new Set(config.legacyEnvironments),
        RoutingTarget.LEGACY_PLATFORM,
      ));
    }

    // ── Priority 2: Feature flag overrides ───────────────────────────────────
    //
    // Each flag name gets its own rule instance so that RoutingDecision.ruleId
    // identifies the exact flag that drove the decision.

    for (const flagName of config.newPlatformFeatureFlags ?? []) {
      rules.push(new FeatureFlagRoutingRule(flagName, RoutingTarget.NEW_PLATFORM));
    }

    for (const flagName of config.legacyFeatureFlags ?? []) {
      rules.push(new FeatureFlagRoutingRule(flagName, RoutingTarget.LEGACY_PLATFORM));
    }

    // ── Priority 3: Game code routing ────────────────────────────────────────

    if (config.newPlatformGameCodes?.length) {
      rules.push(new GameCodeRoutingRule(
        new Set(config.newPlatformGameCodes),
        RoutingTarget.NEW_PLATFORM,
      ));
    }

    if (config.legacyGameCodes?.length) {
      rules.push(new GameCodeRoutingRule(
        new Set(config.legacyGameCodes),
        RoutingTarget.LEGACY_PLATFORM,
      ));
    }

    // ── Priority 4: Product type routing ─────────────────────────────────────

    if (config.newPlatformProductTypes?.length) {
      rules.push(new ProductTypeRoutingRule(
        new Set(config.newPlatformProductTypes),
        RoutingTarget.NEW_PLATFORM,
      ));
    }

    if (config.legacyProductTypes?.length) {
      rules.push(new ProductTypeRoutingRule(
        new Set(config.legacyProductTypes),
        RoutingTarget.LEGACY_PLATFORM,
      ));
    }

    return rules;
  }
}
