import { IRiskRule }       from '../IRiskRule';
import { RiskCheckRequest } from '../../service/RiskCheckRequest';
import { RiskRuleResult }   from '../RiskRuleResult';

/**
 * CompositeStrategy — how a CompositeRiskRule aggregates outcomes from its
 * child rules.
 *
 * ─── FIRST_DECISIVE ──────────────────────────────────────────────────────────
 *
 *   Run child rules in order. The first non-SKIP result is returned immediately:
 *   - ALLOW → returned as-is (short-circuit).
 *   - BLOCK → returned as-is (short-circuit).
 *   - FLAG  → returned as-is (short-circuit).
 *   - SKIP  → continue to the next child.
 *   If all children SKIP, the composite returns SKIP.
 *
 *   Use this when you want the first child that has an opinion to win.
 *   This mirrors the top-level engine's semantics within a sub-group.
 *
 * ─── ALL_MUST_ALLOW ──────────────────────────────────────────────────────────
 *
 *   Run all child rules. Any BLOCK terminates immediately (AND semantics).
 *   Any FLAG is recorded and returned if no BLOCK fires. ALLOW and SKIP are
 *   treated as "this child is satisfied." If all children ALLOW/SKIP, the
 *   composite returns ALLOW.
 *
 *   Use this when every sub-condition must be satisfied for the composite to
 *   pass — e.g. a KYC composite where identity check AND age check AND
 *   address check must all pass.
 */
export type CompositeStrategy =
  | 'FIRST_DECISIVE'
  | 'ALL_MUST_ALLOW';

/**
 * CompositeRiskRule — groups child rules into a single composable `IRiskRule`.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Makes rule sets composable by treating a group of rules as a single rule.
 *   A composite can be registered in the `RiskRuleEngine` exactly like any
 *   other rule, enabling:
 *
 *   - **Layered policies**: group KYC rules into one composite, velocity rules
 *     into another, and combine them at the engine level.
 *   - **Scoped applicability**: a composite can short-circuit early for certain
 *     trigger types and SKIP otherwise, keeping child rules free of that concern.
 *   - **Nesting**: a composite can contain other composites, enabling arbitrarily
 *     deep rule trees while keeping the top-level list flat.
 *
 * ─── Independent testability ──────────────────────────────────────────────────
 *
 *   Because `CompositeRiskRule` implements `IRiskRule`, its `evaluate()` method
 *   is a pure function: no I/O, no state mutation. Each child rule can be unit-
 *   tested individually, and the composite can be tested with stub child rules
 *   without touching the engine or repository.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   // KYC composite — both checks must pass
 *   const kycRule = new CompositeRiskRule(
 *     'kyc-composite',
 *     [identityCheckRule, ageCheckRule],
 *     'ALL_MUST_ALLOW',
 *   );
 *
 *   // Tiered flagging — first flag wins within this group
 *   const velocityRule = new CompositeRiskRule(
 *     'velocity-composite',
 *     [dailyVelocityRule, weeklyVelocityRule],
 *     'FIRST_DECISIVE',
 *   );
 *
 *   const engine = new RiskRuleEngine([bypassRule, kycRule, velocityRule]);
 */
export class CompositeRiskRule implements IRiskRule {
  /** Stable identifier for this composite group. Persisted in RiskDecision.ruleId. */
  readonly ruleId: string;

  /** Optional human-readable description for operator dashboards. */
  readonly description?: string;

  constructor(
    ruleId:      string,
    private readonly _children:  readonly IRiskRule[],
    private readonly _strategy:  CompositeStrategy = 'FIRST_DECISIVE',
    description?: string,
  ) {
    this.ruleId       = ruleId;
    this.description  = description;
  }

  // ─── Evaluation ─────────────────────────────────────────────────────────────

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    switch (this._strategy) {
      case 'FIRST_DECISIVE':
        return this._evaluateFirstDecisive(request);
      case 'ALL_MUST_ALLOW':
        return this._evaluateAllMustAllow(request);
    }
  }

  // ─── Private strategy implementations ──────────────────────────────────────

  /**
   * FIRST_DECISIVE: return the first non-SKIP result from any child rule.
   * Mirrors the top-level engine semantics — useful for sub-groups where the
   * first child with an opinion should win.
   */
  private _evaluateFirstDecisive(request: RiskCheckRequest): RiskRuleResult {
    for (const child of this._children) {
      const result = child.evaluate(request);
      if (result.type !== 'SKIP') {
        return result;
      }
    }
    return RiskRuleResult.skip();
  }

  /**
   * ALL_MUST_ALLOW: every child must pass (no BLOCK, no FLAG) for the composite
   * to return ALLOW. Any BLOCK short-circuits immediately. Any FLAG is returned
   * if no BLOCK fires.
   */
  private _evaluateAllMustAllow(request: RiskCheckRequest): RiskRuleResult {
    let firstFlag: RiskRuleResult | undefined;

    for (const child of this._children) {
      const result = child.evaluate(request);

      if (result.type === 'BLOCK') {
        // Any blocking child terminates the composite immediately.
        return result;
      }

      if (result.type === 'FLAG' && firstFlag === undefined) {
        // Record the first flag; continue so a BLOCK can override it.
        firstFlag = result;
      }

      // ALLOW and SKIP: this child is satisfied; continue to the next.
    }

    // All children evaluated without a BLOCK.
    return firstFlag ?? RiskRuleResult.allow();
  }
}
