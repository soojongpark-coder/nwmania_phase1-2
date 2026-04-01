import { IRiskRule }         from '../IRiskRule';
import { RiskCheckRequest }  from '../../service/RiskCheckRequest';
import { RiskRuleResult }    from '../RiskRuleResult';

/**
 * Configuration for a risk rule group.
 */
export interface RiskRuleGroupConfig {
  /** Unique group identifier (kebab-case). Used in logs, dashboards, scoring. */
  readonly groupId: string;

  /** Human-readable group name for dashboards. */
  readonly displayName: string;

  /** Description of what this group checks. */
  readonly description: string;

  /** The rules in this group, evaluated in order. */
  readonly rules: readonly IRiskRule[];

  /**
   * Scoring weight multiplier for this group.
   * Default: 1.0 — points from this group's rules count at face value.
   * Use > 1.0 to amplify risk for high-priority groups.
   * Use < 1.0 to dampen low-priority groups.
   */
  readonly weight?: number;

  /**
   * Whether this group is enabled.
   * Disabled groups are skipped entirely — no rules are evaluated.
   * Default: true.
   */
  readonly enabled?: boolean;
}

/**
 * Result of evaluating a single rule within a group.
 */
export interface RuleEvaluationEntry {
  readonly ruleId:  string;
  readonly outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK';
  readonly reason?: string;
}

/**
 * Result of evaluating an entire risk rule group.
 */
export interface RiskRuleGroupResult {
  /** The group that was evaluated. */
  readonly groupId:     string;
  readonly displayName: string;

  /** Whether the group was enabled and evaluated. */
  readonly evaluated: boolean;

  /** Per-rule results, in evaluation order. */
  readonly ruleResults: readonly RuleEvaluationEntry[];

  /** Count of each outcome type in this group. */
  readonly summary: {
    readonly allows: number;
    readonly skips:  number;
    readonly flags:  number;
    readonly blocks: number;
  };

  /** The group's weight multiplier. */
  readonly weight: number;

  /** Whether any rule in this group produced a BLOCK. */
  readonly hasBlock: boolean;
}

/**
 * RiskRuleGroup — a named, configurable group of risk rules.
 *
 * Unlike CompositeRiskRule (which implements IRiskRule and uses
 * short-circuit strategies), RiskRuleGroup evaluates **all** rules
 * in the group and produces detailed per-rule results. This makes it
 * suitable for scoring (where every signal matters) rather than
 * binary decision-making.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Groups are configurable (enable/disable, weight multiplier)
 *   - All rules in the group are always evaluated (no short-circuit)
 *   - Results include per-rule detail for explainability
 *   - Groups can be composed into a GroupedRiskScoringService
 *
 * @example
 * const accountGroup = new RiskRuleGroup({
 *   groupId:     'account-trading-risk',
 *   displayName: 'Account Trading Risk',
 *   description: 'Rules specific to game account trades',
 *   rules:       [accountValueRule, accountAgeRule, accountAccessRule],
 *   weight:      1.5, // amplify account trade risk
 * });
 *
 * const result = accountGroup.evaluate(request);
 * console.log(result.summary.flags); // number of flags in this group
 */
export class RiskRuleGroup {
  readonly groupId:     string;
  readonly displayName: string;
  readonly description: string;
  readonly weight:      number;
  readonly enabled:     boolean;

  private readonly _rules: readonly IRiskRule[];

  constructor(config: RiskRuleGroupConfig) {
    this.groupId     = config.groupId;
    this.displayName = config.displayName;
    this.description = config.description;
    this.weight      = config.weight ?? 1.0;
    this.enabled     = config.enabled ?? true;
    this._rules      = config.rules;
  }

  /** The rules in this group (for inspection). */
  get rules(): readonly IRiskRule[] {
    return this._rules;
  }

  /** Number of rules in this group. */
  get ruleCount(): number {
    return this._rules.length;
  }

  /**
   * Evaluate all rules in this group against a request.
   *
   * All rules are evaluated regardless of outcome (no short-circuit).
   * Returns a RiskRuleGroupResult with per-rule detail.
   *
   * If the group is disabled, returns a result with `evaluated: false`
   * and empty rule results.
   */
  evaluate(request: RiskCheckRequest): RiskRuleGroupResult {
    if (!this.enabled) {
      return {
        groupId:     this.groupId,
        displayName: this.displayName,
        evaluated:   false,
        ruleResults: [],
        summary:     { allows: 0, skips: 0, flags: 0, blocks: 0 },
        weight:      this.weight,
        hasBlock:    false,
      };
    }

    const ruleResults: RuleEvaluationEntry[] = [];
    let allows = 0;
    let skips  = 0;
    let flags  = 0;
    let blocks = 0;

    for (const rule of this._rules) {
      const result = rule.evaluate(request);

      ruleResults.push({
        ruleId:  rule.ruleId,
        outcome: result.type,
        reason:  'reason' in result ? result.reason : undefined,
      });

      switch (result.type) {
        case 'ALLOW': allows++; break;
        case 'SKIP':  skips++;  break;
        case 'FLAG':  flags++;  break;
        case 'BLOCK': blocks++; break;
      }
    }

    return {
      groupId:     this.groupId,
      displayName: this.displayName,
      evaluated:   true,
      ruleResults,
      summary:     { allows, skips, flags, blocks },
      weight:      this.weight,
      hasBlock:    blocks > 0,
    };
  }
}
