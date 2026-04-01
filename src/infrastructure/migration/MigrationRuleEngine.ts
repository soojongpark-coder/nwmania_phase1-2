import { IMigrationRule }     from './IMigrationRule';
import { MigrationContext }   from './MigrationContext';
import { MigrationDecision }  from './MigrationDecision';
import { MigrationTarget }    from './MigrationTarget.enum';

/**
 * MigrationRuleEngine — evaluates migration rules in priority order.
 *
 * First ROUTE_TO wins (short-circuit). If all rules SKIP, the engine
 * returns the configured default target.
 *
 * Pure evaluation — no I/O, no side effects.
 */
export class MigrationRuleEngine {
  private readonly _rules:         readonly IMigrationRule[];
  private readonly _defaultTarget: MigrationTarget;

  constructor(
    rules:         readonly IMigrationRule[],
    defaultTarget: MigrationTarget = MigrationTarget.LEGACY_PLATFORM,
  ) {
    this._rules         = rules;
    this._defaultTarget = defaultTarget;
  }

  /** The rules in evaluation order (for inspection). */
  get rules(): readonly IMigrationRule[] {
    return this._rules;
  }

  /** The fallback target when no rule matches. */
  get defaultTarget(): MigrationTarget {
    return this._defaultTarget;
  }

  /**
   * Evaluate all rules in order. First ROUTE_TO wins.
   */
  evaluate(context: MigrationContext): MigrationDecision {
    let evaluated = 0;

    for (const rule of this._rules) {
      evaluated++;
      const result = rule.evaluate(context);

      if (result.type === 'ROUTE_TO') {
        return {
          target:         result.target,
          reason:         result.reason,
          ruleId:         rule.ruleId,
          isDefault:      false,
          rulesEvaluated: evaluated,
        };
      }
    }

    // No rule matched — use default.
    return {
      target:         this._defaultTarget,
      reason:         `No migration rule matched — defaulting to ${this._defaultTarget}`,
      ruleId:         undefined,
      isDefault:      true,
      rulesEvaluated: evaluated,
    };
  }
}
