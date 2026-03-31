import { RoutingContext }    from '../model/RoutingContext';
import { IRoutingRule }      from './IRoutingRule';
import { RoutingRuleResult } from './RoutingRuleResult';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * FeatureFlagRoutingRule — routes traffic when a specific feature flag is enabled.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Feature flags provide a platform-wide on/off switch for routing. This lets
 *   operators toggle routing behaviour at runtime (via environment variables in
 *   Phase 1, or a remote config service in Phase 2) without redeployment or
 *   game-code / product-type configuration changes.
 *
 *   Typical use cases:
 *   - Global kill switch: if 'ROUTING_FORCE_LEGACY' is enabled, send all
 *     traffic back to the legacy platform regardless of game code.
 *   - Gradual rollout: enable 'NEW_PLATFORM_ROUTING_ENABLED' to begin routing
 *     matched traffic to the new platform in a controlled way.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF context.featureFlags is absent                    → SKIP
 *   IF context.featureFlags does NOT contain flagName    → SKIP
 *   IF context.featureFlags contains flagName            → ROUTE_TO(_target, reason)
 *
 * ─── Feature flag resolution ──────────────────────────────────────────────────
 *
 *   This rule does NOT call `IFeatureFlagService` directly. The caller is
 *   responsible for resolving enabled flags into `RoutingContext.featureFlags`
 *   (a `ReadonlySet<string>`) before invoking the routing policy. This keeps
 *   the rule pure — no I/O, no constructor injection of an external service.
 *
 *   Typical caller pattern:
 *
 *     const enabledFlags = new Set(
 *       Object.values(FeatureFlag).filter(f => featureFlagService.isEnabled(f)),
 *     );
 *     const decision = routingService.route({ ...context, featureFlags: enabledFlags });
 *
 * ─── ruleId uniqueness ────────────────────────────────────────────────────────
 *
 *   The `ruleId` includes the flag name (`feature-flag-routing:<flagName>`) so
 *   that `RoutingDecision.ruleId` identifies exactly which flag caused the
 *   routing decision in structured logs.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `flagName` — The exact flag name to check in `context.featureFlags`.
 *                Case-sensitive; must match what is written into the context.
 *
 *   `target`   — Where to route when the flag is enabled.
 *                No default — the target must always be explicit because the
 *                same flag might route to either platform depending on intent.
 *
 * @example
 * // Route to new platform when the global routing flag is on:
 * new FeatureFlagRoutingRule('NEW_PLATFORM_ROUTING_ENABLED', RoutingTarget.NEW_PLATFORM)
 *
 * // Force legacy for all traffic when the kill switch is on:
 * new FeatureFlagRoutingRule('ROUTING_FORCE_LEGACY', RoutingTarget.LEGACY_PLATFORM)
 */
export class FeatureFlagRoutingRule implements IRoutingRule {
  readonly ruleId:      string;
  readonly description: string;

  constructor(
    private readonly _flagName: string,
    private readonly _target:   RoutingTarget,
  ) {
    // Include the flag name in the ruleId so decision logs identify the exact flag.
    this.ruleId      = `feature-flag-routing:${_flagName}`;
    this.description = `Routes to ${_target} when feature flag '${_flagName}' is enabled`;
  }

  evaluate(context: RoutingContext): RoutingRuleResult {
    if (!context.featureFlags) {
      return RoutingRuleResult.skip();
    }

    if (context.featureFlags.has(this._flagName)) {
      return RoutingRuleResult.routeTo(
        this._target,
        `Feature flag '${this._flagName}' is enabled → ${this._target}`,
      );
    }

    return RoutingRuleResult.skip();
  }
}
