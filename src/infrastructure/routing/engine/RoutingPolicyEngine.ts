import { IRoutingRule }      from '../rules/IRoutingRule';
import { RoutingContext }    from '../model/RoutingContext';
import { RoutingDecision }   from '../model/RoutingDecision';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * RoutingPolicyEngine — pure, synchronous rule evaluation for platform routing.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Evaluates an ordered list of `IRoutingRule` instances against a single
 *   `RoutingContext` and returns a `RoutingDecision`. The engine has no I/O
 *   dependencies — it is a pure function over the rule list and context.
 *
 *   This separation of evaluation from wiring / persistence makes the engine:
 *   - Independently testable (no mock repositories, no containers)
 *   - Reusable            (embed in any service without wiring changes)
 *   - Composable          (wrap in a composite rule for nested groups)
 *
 * ─── Engine semantics ─────────────────────────────────────────────────────────
 *
 *   Rules are evaluated in the order supplied to the constructor.
 *
 *   ROUTE_TO — Short-circuit: return a decision with the matched target, the
 *              rule's reason, and the rule's ruleId. No further rules run.
 *
 *   SKIP     — No opinion: continue to the next rule.
 *
 *   If ALL rules SKIP (or the rule list is empty), return the configured
 *   default target. The decision will have `isDefault: true` and no `ruleId`.
 *
 * ─── Priority ─────────────────────────────────────────────────────────────────
 *
 *   The FIRST rule to return ROUTE_TO wins. Register higher-priority rules
 *   earlier in the list. The recommended priority order used by
 *   `StaticRoutingPolicyService`:
 *
 *     1. EnvironmentRoutingRule  (override for specific environments)
 *     2. FeatureFlagRoutingRule  (global platform-wide toggle)
 *     3. GameCodeRoutingRule     (per-game routing)
 *     4. ProductTypeRoutingRule  (per-product-type routing, lowest priority)
 *
 * ─── Phase 2: async rules ─────────────────────────────────────────────────────
 *
 *   If a rule needs I/O (e.g. remote flag service, per-user DB lookup), change
 *   `IRiskRule.evaluate()` to `Promise<RoutingRuleResult>`, add `async` to
 *   `evaluate()` below, and `await rule.evaluate(context)`. All existing
 *   synchronous rules remain valid — their results resolve trivially.
 */
export class RoutingPolicyEngine {
  constructor(
    private readonly _rules:         readonly IRoutingRule[],
    private readonly _defaultTarget: RoutingTarget = RoutingTarget.LEGACY_PLATFORM,
  ) {}

  // ─── Public API ─────────────────────────────────────────────────────────────

  /**
   * Evaluate all rules against the context and return a routing decision.
   *
   * Never throws. Always returns a concrete `RoutingDecision`.
   */
  evaluate(context: RoutingContext): RoutingDecision {
    for (const rule of this._rules) {
      const result = rule.evaluate(context);

      if (result.type === 'ROUTE_TO') {
        // First decisive rule wins — short-circuit.
        return {
          target:    result.target,
          reason:    result.reason,
          ruleId:    rule.ruleId,
          isDefault: false,
        };
      }

      // SKIP — continue to next rule.
    }

    // No rule matched — fall back to the configured default.
    return this._defaultDecision();
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private _defaultDecision(): RoutingDecision {
    return {
      target:    this._defaultTarget,
      reason:    `No routing rule matched; using default target (${this._defaultTarget})`,
      ruleId:    undefined,
      isDefault: true,
    };
  }
}
