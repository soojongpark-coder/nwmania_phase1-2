import { IRiskRule }               from '../../domain/rules/IRiskRule';
import { RiskCheckRequest }        from '../../domain/service/RiskCheckRequest';
import { RiskScore }               from '../../domain/value-objects/RiskScore.vo';
import { RiskScoreContribution }   from '../../domain/model/RiskScoreContribution';

/**
 * Configures the point value for each rule outcome type.
 *
 * The default weights are designed so that:
 *   - A single FLAG (20 pts) puts the score in LOW range
 *   - Two FLAGs (40 pts) reach MEDIUM
 *   - Three FLAGs (60 pts) reach HIGH
 *   - A single BLOCK (50 pts) reaches MEDIUM immediately
 *   - BLOCK + FLAG (70 pts) reaches HIGH
 *   - Two BLOCKs would be CRITICAL (but short-circuit prevents this
 *     in the rule engine — the scoring service evaluates all rules)
 *
 * Override these via the constructor for per-deployment tuning.
 */
export interface RiskScoringWeights {
  /** Points added per FLAG outcome. Default: 20. */
  readonly flagPoints:  number;
  /** Points added per BLOCK outcome. Default: 50. */
  readonly blockPoints: number;
  /** Points added per ALLOW outcome. Default: 0 (bypass). */
  readonly allowPoints: number;
  /** Points added per SKIP outcome. Default: 0 (no opinion). */
  readonly skipPoints:  number;
}

const DEFAULT_WEIGHTS: RiskScoringWeights = {
  flagPoints:  20,
  blockPoints: 50,
  allowPoints: 0,
  skipPoints:  0,
};

/**
 * Per-rule weight override. Allows specific rules to contribute more
 * or fewer points than the default for their outcome type.
 *
 * @example
 * // The high-amount rule contributes 40 points (instead of default 20 for FLAG).
 * { ruleId: 'high-amount-trade', points: 40 }
 */
export interface RuleWeightOverride {
  readonly ruleId: string;
  readonly points: number;
}

/**
 * RiskScoringService — evaluates all rules against a request and
 * produces a numeric RiskScore with full explainability.
 *
 * Unlike the RiskRuleEngine (which short-circuits on ALLOW/BLOCK),
 * this service evaluates **every** rule to build a complete score.
 * This is intentional — scoring requires all signals, not just the
 * first decisive one.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Evaluates all rules (no short-circuit)
 *   - Maps each outcome to points via configurable weights
 *   - Supports per-rule weight overrides
 *   - Produces an immutable RiskScore with contributions for audit
 *   - Does NOT mutate any aggregate (no Trade, Wallet, etc.)
 *
 * @example
 * const service = new RiskScoringService(rules);
 * const score = service.evaluate(request);
 *
 * if (score.level === RiskLevel.CRITICAL) {
 *   // escalate to admin
 * }
 * console.log(score.explain());
 */
export class RiskScoringService {
  private readonly _rules:     readonly IRiskRule[];
  private readonly _weights:   RiskScoringWeights;
  private readonly _overrides: ReadonlyMap<string, number>;

  constructor(
    rules:     readonly IRiskRule[],
    weights:   Partial<RiskScoringWeights> = {},
    overrides: readonly RuleWeightOverride[] = [],
  ) {
    this._rules   = rules;
    this._weights = { ...DEFAULT_WEIGHTS, ...weights };

    const overrideMap = new Map<string, number>();
    for (const o of overrides) {
      overrideMap.set(o.ruleId, o.points);
    }
    this._overrides = overrideMap;
  }

  /**
   * Evaluate all rules and produce an aggregate RiskScore.
   *
   * Every rule is evaluated regardless of outcome (no short-circuit).
   * Each rule's result is mapped to a RiskScoreContribution with
   * points determined by weights and overrides.
   */
  evaluate(request: RiskCheckRequest): RiskScore {
    const contributions: RiskScoreContribution[] = [];

    for (const rule of this._rules) {
      const result = rule.evaluate(request);

      const points = this._resolvePoints(rule.ruleId, result.type);

      contributions.push({
        ruleId:      rule.ruleId,
        description: rule.description ?? rule.ruleId,
        points,
        outcome:     result.type,
        reason:      'reason' in result ? result.reason : undefined,
      });
    }

    return RiskScore.from(contributions);
  }

  /** Get the configured weights (for inspection/testing). */
  get weights(): RiskScoringWeights {
    return { ...this._weights };
  }

  // ─── Private ────────────────────────────────────────────────────────────

  private _resolvePoints(ruleId: string, outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK'): number {
    // Per-rule override takes precedence (only for FLAG/BLOCK — ALLOW/SKIP always use defaults).
    if ((outcome === 'FLAG' || outcome === 'BLOCK') && this._overrides.has(ruleId)) {
      return this._overrides.get(ruleId)!;
    }

    switch (outcome) {
      case 'FLAG':  return this._weights.flagPoints;
      case 'BLOCK': return this._weights.blockPoints;
      case 'ALLOW': return this._weights.allowPoints;
      case 'SKIP':  return this._weights.skipPoints;
    }
  }
}
