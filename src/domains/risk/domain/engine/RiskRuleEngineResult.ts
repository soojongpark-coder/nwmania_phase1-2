import { RiskDecisionType } from '../enums/RiskDecisionType.enum';

/**
 * RiskFlagEntry — a single FLAG outcome collected during engine evaluation.
 *
 * The engine collects every FLAG that fires (not just the first) so callers
 * have a complete picture of all signals raised during evaluation.
 */
export interface RiskFlagEntry {
  /** The stable rule ID of the rule that raised this flag. */
  readonly ruleId: string;
  /** Human-readable description of why the flag was raised. */
  readonly reason: string;
}

/**
 * RiskRuleEngineResult — the pure output of `RiskRuleEngine.run()`.
 *
 * ─── Relationship to RiskDecision ────────────────────────────────────────────
 *
 *   `RiskRuleEngineResult` is the evaluation-only output of the rule engine.
 *   It carries no identity (no `decisionId`), no timestamp, and no correlation
 *   context. Those fields are added by the service layer when it constructs a
 *   `RiskDecision` for persistence.
 *
 *   This separation makes the engine independently testable: you can exercise
 *   the full evaluation logic without a log repository or any I/O.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   decision  — the aggregate outcome across all rules (ALLOW, FLAG, or BLOCK).
 *   reason    — the reason string from the first decisive rule (BLOCK or FLAG).
 *               Absent when decision is ALLOW and no rule explicitly fired.
 *   ruleId    — the ruleId of the first decisive rule. Absent for implicit ALLOW
 *               (no rule fired).
 *   flags     — ALL FLAG outcomes raised during evaluation, in the order they
 *               were produced. Empty when decision is ALLOW or BLOCK with no
 *               preceding flags. The service layer uses `flags[0]` for the
 *               persisted `RiskDecision.ruleId` when decision is FLAG.
 */
export interface RiskRuleEngineResult {
  readonly decision: RiskDecisionType;
  readonly reason?:  string;
  readonly ruleId?:  string;
  /**
   * Complete list of all FLAG signals raised, even when the final decision
   * is overridden by a later BLOCK. Useful for analytics and operator dashboards.
   */
  readonly flags:    ReadonlyArray<RiskFlagEntry>;
}
