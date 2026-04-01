import { RiskCheckRequest }       from '../../domain/service/RiskCheckRequest';
import { RiskScore }             from '../../domain/value-objects/RiskScore.vo';
import { RiskScoreContribution } from '../../domain/model/RiskScoreContribution';
import {
  RiskRuleGroup,
  RiskRuleGroupResult,
}                                from '../../domain/rules/groups/RiskRuleGroup';

/**
 * Aggregate result from all groups, including per-group detail.
 */
export interface GroupedRiskScoringResult {
  /** The aggregate numeric score across all groups. */
  readonly score: RiskScore;

  /** Per-group results for inspection and dashboards. */
  readonly groupResults: readonly RiskRuleGroupResult[];
}

/** Default points for FLAG/BLOCK when no per-group override is set. */
const DEFAULT_FLAG_POINTS  = 20;
const DEFAULT_BLOCK_POINTS = 50;

/**
 * GroupedRiskScoringService — evaluates multiple RiskRuleGroups and
 * produces a single aggregate RiskScore with per-group detail.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Each group is evaluated independently (all rules, no short-circuit)
 *   - Each group's contributions are weighted by the group's weight multiplier
 *   - All contributions are merged into a single RiskScore for the final assessment
 *   - Per-group results are preserved for dashboards and explainability
 *   - Disabled groups are skipped (no rules evaluated, no contributions)
 *   - No Trade or Wallet mutation — pure scoring
 *
 * @example
 * const service = new GroupedRiskScoringService([
 *   accountTradingGroup,   // weight: 1.5
 *   highAmountGroup,       // weight: 1.0
 *   newUserGroup,          // weight: 1.0
 *   suspiciousBehaviorGroup, // weight: 2.0
 * ]);
 *
 * const result = service.evaluate(request);
 * console.log(result.score.level);       // RiskLevel
 * console.log(result.score.explain());   // human-readable breakdown
 * for (const gr of result.groupResults) {
 *   console.log(gr.groupId, gr.summary); // per-group summary
 * }
 */
export class GroupedRiskScoringService {
  private readonly _groups:     readonly RiskRuleGroup[];
  private readonly _flagPoints:  number;
  private readonly _blockPoints: number;

  constructor(
    groups:      readonly RiskRuleGroup[],
    flagPoints:  number = DEFAULT_FLAG_POINTS,
    blockPoints: number = DEFAULT_BLOCK_POINTS,
  ) {
    this._groups      = groups;
    this._flagPoints  = flagPoints;
    this._blockPoints = blockPoints;
  }

  /** The configured groups (for inspection). */
  get groups(): readonly RiskRuleGroup[] {
    return this._groups;
  }

  /**
   * Evaluate all groups and produce an aggregate score.
   */
  evaluate(request: RiskCheckRequest): GroupedRiskScoringResult {
    const allContributions: RiskScoreContribution[] = [];
    const groupResults:     RiskRuleGroupResult[]   = [];

    for (const group of this._groups) {
      const groupResult = group.evaluate(request);
      groupResults.push(groupResult);

      if (!groupResult.evaluated) continue;

      // Convert each rule's outcome to a weighted contribution.
      for (const entry of groupResult.ruleResults) {
        const basePoints = this._pointsForOutcome(entry.outcome);
        const weighted   = Math.round(basePoints * groupResult.weight);

        allContributions.push({
          ruleId:      `${group.groupId}/${entry.ruleId}`,
          description: `[${group.displayName}] ${entry.ruleId}`,
          points:      weighted,
          outcome:     entry.outcome,
          reason:      entry.reason,
        });
      }
    }

    return {
      score:        RiskScore.from(allContributions),
      groupResults,
    };
  }

  // ─── Private ────────────────────────────────────────────────────────────

  private _pointsForOutcome(outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK'): number {
    switch (outcome) {
      case 'FLAG':  return this._flagPoints;
      case 'BLOCK': return this._blockPoints;
      case 'ALLOW': return 0;
      case 'SKIP':  return 0;
    }
  }
}
