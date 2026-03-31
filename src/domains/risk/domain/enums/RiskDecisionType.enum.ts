/**
 * RiskDecisionType — the outcome of a risk evaluation.
 *
 * ─── Semantics ────────────────────────────────────────────────────────────────
 *
 *   ALLOW — the operation is clean. Proceed normally.
 *           Phase 1: AllowAllRiskCheckService always returns ALLOW.
 *
 *   FLAG  — the operation looks suspicious but is not definitively blocked.
 *           Log the decision, trigger enhanced monitoring, and proceed.
 *           Phase 2: notify the Risk ops team; apply soft limits; schedule review.
 *           The caller continues with normal flow — FLAG is never a hard stop.
 *
 *   BLOCK — the operation is rejected by risk policy.
 *           The caller must return RiskBlockedException (403) immediately.
 *           No aggregates are created; no funds are moved.
 *           Phase 2: persist a block record, notify the affected user, and log
 *           for compliance.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value ('ALLOW', 'FLAG', 'BLOCK') — not an ordinal.
 *   This keeps RiskDecision log rows human-readable in the DB.
 */
export enum RiskDecisionType {
  /** Operation is permitted. No action required. */
  ALLOW = 'ALLOW',

  /**
   * Operation is permitted but flagged for review.
   * Phase 2: trigger enhanced monitoring and notify risk ops team.
   */
  FLAG = 'FLAG',

  /**
   * Operation is blocked by risk policy.
   * The caller returns RiskBlockedException (403) and stops processing.
   */
  BLOCK = 'BLOCK',
}
