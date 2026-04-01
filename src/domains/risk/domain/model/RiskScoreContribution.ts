/**
 * RiskScoreContribution — a single rule's contribution to the aggregate
 * risk score.
 *
 * Every contribution is preserved for explainability — operators can
 * inspect exactly which rules fired, what points they added, and why.
 *
 * Contributions are immutable. The aggregate score is the sum of all
 * contributions' `points` values, clamped to [0, 100].
 */
export interface RiskScoreContribution {
  /** The ruleId of the rule that produced this contribution. */
  readonly ruleId: string;

  /** Human-readable rule description (for dashboards). */
  readonly description: string;

  /**
   * Points contributed by this rule.
   *
   * Positive values increase risk; zero means the rule fired but
   * contributed no score (informational flag). Negative values are
   * not permitted — use ALLOW in the rule to bypass scoring entirely.
   */
  readonly points: number;

  /**
   * The rule's original outcome (ALLOW, SKIP, FLAG, BLOCK).
   * Preserved so the scoring service knows which outcome triggered
   * this contribution.
   */
  readonly outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK';

  /** Reason from the rule (present for FLAG and BLOCK). */
  readonly reason?: string;
}
