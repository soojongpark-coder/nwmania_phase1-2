import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskLevel }        from '../../domains/risk/domain/enums/RiskLevel.enum';
import { RiskDecisionLog }  from '../../domains/risk/domain/model/RiskDecisionLog';

/**
 * RiskEvaluationResult — the unified output consumed by all flows
 * (trade creation, payment initiation, account listing creation).
 *
 * Wraps the full RiskDecisionLog so callers get both the binary
 * decision (allow/flag/block) and the numeric score for logging,
 * without needing to understand the scoring internals.
 *
 * ─── Caller contract ──────────────────────────────────────────────────────────
 *
 *   1. Check `isBlocked` — if true, reject the operation immediately.
 *   2. Check `isFlagged` — if true, continue but annotate the operation
 *      with the riskLogId for monitoring.
 *   3. Use `riskLogId` to link the risk decision to the operation's audit trail.
 *   4. Use `score` and `level` for dashboards and threshold-based routing.
 */
export class RiskEvaluationResult {
  /** The full decision log (persisted before this result is returned). */
  readonly log: RiskDecisionLog;

  private constructor(log: RiskDecisionLog) {
    this.log = log;
  }

  static from(log: RiskDecisionLog): RiskEvaluationResult {
    return new RiskEvaluationResult(log);
  }

  // ─── Convenience accessors ────────────────────────────────────────────

  /** The log entry ID — use to link this decision to the operation. */
  get riskLogId(): string {
    return this.log.logId;
  }

  /** Final decision: ALLOW, FLAG, or BLOCK. */
  get decision(): RiskDecisionType {
    return this.log.decision;
  }

  /** True when the operation should be rejected. */
  get isBlocked(): boolean {
    return this.log.decision === RiskDecisionType.BLOCK;
  }

  /** True when the operation should continue but with elevated monitoring. */
  get isFlagged(): boolean {
    return this.log.decision === RiskDecisionType.FLAG;
  }

  /** True when the operation can proceed normally. */
  get isAllowed(): boolean {
    return this.log.decision === RiskDecisionType.ALLOW;
  }

  /** Numeric score (0–100). */
  get score(): number {
    return this.log.score;
  }

  /** Derived risk level. */
  get level(): RiskLevel {
    return this.log.level;
  }

  /** Primary reason (from the highest-impact rule). */
  get reason(): string | undefined {
    return this.log.reason;
  }

  /** The ruleId of the primary (highest-impact) rule. */
  get primaryRuleId(): string | undefined {
    return this.log.primaryRuleId;
  }
}
