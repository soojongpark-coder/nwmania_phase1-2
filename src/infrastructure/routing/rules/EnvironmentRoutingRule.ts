import { RoutingContext }    from '../model/RoutingContext';
import { IRoutingRule }      from './IRoutingRule';
import { RoutingRuleResult } from './RoutingRuleResult';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * EnvironmentRoutingRule — routes traffic based on the runtime environment.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Certain environments should always be routed to a specific platform,
 *   regardless of game code or product type:
 *
 *   - 'test' and 'development': always use the new platform so developers
 *     and CI pipelines exercise the new code paths without touching production.
 *   - 'production' (explicit legacy pin): temporarily force legacy while a
 *     specific game or product type is being rolled back.
 *   - 'staging': route to the new platform to validate it before prod rollout.
 *
 *   Because environment rules run FIRST in `StaticRoutingPolicyService`, they
 *   act as overrides — a production kill-switch or a dev always-new-platform
 *   rule takes precedence over game-code and product-type rules.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF context.environment is absent               → SKIP (no opinion)
 *   IF environment is in _matchEnvironments        → ROUTE_TO(_target, reason)
 *   OTHERWISE                                      → SKIP
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `matchEnvironments` — `ReadonlySet<string>` of environment names to match.
 *                         An empty set is valid; the rule always SKIPs (no-op).
 *
 *   `target`            — Where to route when the environment matches. No
 *                         default — must always be explicit because the same
 *                         class is used for both "force new" and "force legacy"
 *                         rules.
 *
 * ─── Priority ─────────────────────────────────────────────────────────────────
 *
 *   In `StaticRoutingPolicyService`, environment rules are registered FIRST
 *   (highest priority). They fire before feature-flag, game-code, or
 *   product-type rules.
 *
 * @example
 * // Always use new platform in test/dev:
 * new EnvironmentRoutingRule(
 *   new Set(['test', 'development']),
 *   RoutingTarget.NEW_PLATFORM,
 * )
 *
 * // Force legacy in production during a rollback:
 * new EnvironmentRoutingRule(
 *   new Set(['production']),
 *   RoutingTarget.LEGACY_PLATFORM,
 * )
 */
export class EnvironmentRoutingRule implements IRoutingRule {
  readonly ruleId      = 'environment-routing';
  readonly description: string;

  constructor(
    private readonly _matchEnvironments: ReadonlySet<string>,
    private readonly _target:            RoutingTarget,
  ) {
    const envList    = [..._matchEnvironments].join(', ') || '(none)';
    this.description = `Routes to ${_target} for environments: [${envList}]`;
  }

  evaluate(context: RoutingContext): RoutingRuleResult {
    if (!context.environment) {
      return RoutingRuleResult.skip();
    }

    if (this._matchEnvironments.has(context.environment)) {
      return RoutingRuleResult.routeTo(
        this._target,
        `Environment '${context.environment}' matched routing rule → ${this._target}`,
      );
    }

    return RoutingRuleResult.skip();
  }
}
