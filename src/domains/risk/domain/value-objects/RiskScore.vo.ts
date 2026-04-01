import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { RiskLevel, riskLevelFromScore } from '../enums/RiskLevel.enum';
import { RiskScoreContribution }   from '../model/RiskScoreContribution';

/**
 * RiskScore — immutable value object representing an aggregate risk
 * assessment result.
 *
 * Combines a numeric score (0–100), a derived RiskLevel, and the full
 * list of rule contributions for explainability.
 *
 * ─── Immutability ─────────────────────────────────────────────────────────────
 *
 *   RiskScore is fully immutable. The contributions array is frozen at
 *   construction. Use the static factories to build instances.
 *
 * ─── Score semantics ──────────────────────────────────────────────────────────
 *
 *   0   = no risk signals detected
 *   100 = maximum risk; should be blocked or escalated
 *
 *   The score is the sum of all contributions' points, clamped to [0, 100].
 *   The level is derived from the score via configurable thresholds.
 *
 * @example
 * const score = RiskScore.from(contributions);
 * if (score.level === RiskLevel.CRITICAL) { ... }
 * console.log(score.explain()); // human-readable breakdown
 */
export class RiskScore {
  private readonly _score:          number;
  private readonly _level:          RiskLevel;
  private readonly _contributions:  readonly RiskScoreContribution[];
  private readonly _hasBlock:       boolean;

  private constructor(
    score:         number,
    level:         RiskLevel,
    contributions: readonly RiskScoreContribution[],
    hasBlock:      boolean,
  ) {
    this._score         = score;
    this._level         = level;
    this._contributions = contributions;
    this._hasBlock       = hasBlock;
  }

  // ─── Static factories ────────────────────────────────────────────────

  /**
   * Build a RiskScore from an array of rule contributions.
   * Score = sum of points, clamped to [0, 100].
   * Level derived from score.
   */
  static from(contributions: readonly RiskScoreContribution[]): RiskScore {
    const rawScore = contributions.reduce((sum, c) => sum + c.points, 0);
    const clamped  = Math.max(0, Math.min(100, rawScore));
    const level    = riskLevelFromScore(clamped);
    const hasBlock = contributions.some((c) => c.outcome === 'BLOCK');

    return new RiskScore(
      clamped,
      level,
      Object.freeze([...contributions]),
      hasBlock,
    );
  }

  /** Create a zero-score (no risk signals). */
  static zero(): RiskScore {
    return new RiskScore(0, RiskLevel.LOW, Object.freeze([]), false);
  }

  // ─── Accessors ──────────────────────────────────────────────────────

  /** Numeric score, 0–100. */
  get score(): number {
    return this._score;
  }

  /** Derived risk level. */
  get level(): RiskLevel {
    return this._level;
  }

  /** All rule contributions, in evaluation order. */
  get contributions(): readonly RiskScoreContribution[] {
    return this._contributions;
  }

  /** True if any rule produced a BLOCK outcome. */
  get hasBlock(): boolean {
    return this._hasBlock;
  }

  /** Number of rules that contributed (non-SKIP). */
  get activeRuleCount(): number {
    return this._contributions.filter((c) => c.outcome !== 'SKIP').length;
  }

  /** Contributions from rules that produced FLAG or BLOCK. */
  get flagsAndBlocks(): readonly RiskScoreContribution[] {
    return this._contributions.filter(
      (c) => c.outcome === 'FLAG' || c.outcome === 'BLOCK',
    );
  }

  // ─── Explainability ─────────────────────────────────────────────────

  /**
   * Human-readable breakdown of the score for admin dashboards.
   *
   * @example
   * "Score: 75 (HIGH) — 3 rule(s) active
   *   [+40] high-amount-trade (FLAG): Trade amount exceeds ₩500,000
   *   [+20] first-trade-limit (FLAG): Buyer's first trade
   *   [+15] velocity-check (FLAG): 3 trades in last hour"
   */
  explain(): string {
    const header = `Score: ${this._score} (${this._level}) — ${this.activeRuleCount} rule(s) active`;

    if (this._contributions.length === 0) {
      return `${header}\n  (no contributions)`;
    }

    const lines = this._contributions
      .filter((c) => c.outcome !== 'SKIP')
      .map((c) => {
        const sign   = c.points >= 0 ? '+' : '';
        const reason = c.reason ? `: ${c.reason}` : '';
        return `  [${sign}${c.points}] ${c.ruleId} (${c.outcome})${reason}`;
      });

    return [header, ...lines].join('\n');
  }

  // ─── Serialisation ────────────────────────────────────────────────

  /** Plain object for persistence / API responses. */
  toSnapshot(): {
    score:         number;
    level:         RiskLevel;
    hasBlock:      boolean;
    contributions: readonly RiskScoreContribution[];
  } {
    return {
      score:         this._score,
      level:         this._level,
      hasBlock:      this._hasBlock,
      contributions: this._contributions,
    };
  }
}
