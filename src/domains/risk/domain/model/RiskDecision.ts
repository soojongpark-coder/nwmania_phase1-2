import { RiskDecisionType } from '../enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../enums/RiskCheckTrigger.enum';

/**
 * RiskDecision — the immutable outcome of a single risk evaluation.
 *
 * Produced by IRiskCheckService.check() and persisted to IRiskLogRepository
 * as an append-only audit record. Never mutated after creation.
 *
 * ─── Field notes ──────────────────────────────────────────────────────────────
 *
 *   decisionId    — UUID; stable identifier for idempotent re-querying and
 *                   linking to downstream alert/notification records.
 *
 *   tradeId       — The trade this decision relates to. Absent (undefined) for
 *                   TRADE_INITIATION checks because the trade aggregate is
 *                   created only if the decision is ALLOW or FLAG.
 *                   Phase 2: backfill via correlationId once the trade is saved.
 *
 *   buyerId       — Identifies the buyer for user-level rate limiting and
 *                   history analysis.
 *
 *   sellerId      — Identifies the seller for counterparty risk correlation.
 *
 *   trigger       — Which operation initiated the check. Allows log consumers
 *                   to filter by lifecycle stage without parsing reason strings.
 *
 *   type          — ALLOW / FLAG / BLOCK. The caller acts on this field only.
 *
 *   reason        — Human-readable explanation. Always present for FLAG and BLOCK;
 *                   omitted for ALLOW (no anomaly to describe).
 *                   Phase 2: map to structured reason codes for the ops dashboard.
 *
 *   ruleId        — Opaque identifier of the specific rule that produced this
 *                   decision. Absent for Phase 1 stub decisions.
 *                   Phase 2: correlate to a versioned rule registry.
 *
 *   decidedAt     — Wall-clock time when the decision was produced. Used for
 *                   time-windowed analysis (e.g. "blocks per hour").
 *
 *   correlationId — Request tracing ID. Links the decision to the HTTP request
 *                   log entry and all domain events from the same request.
 */
export interface RiskDecision {
  readonly decisionId:    string;
  /** Absent for TRADE_INITIATION checks — trade does not exist yet. */
  readonly tradeId?:      string;
  readonly buyerId:       string;
  readonly sellerId:      string;
  readonly trigger:       RiskCheckTrigger;
  readonly type:          RiskDecisionType;
  /** Populated for FLAG and BLOCK. Absent for ALLOW. */
  readonly reason?:       string;
  /** Phase 2: link to the versioned rule that fired. */
  readonly ruleId?:       string;
  readonly decidedAt:     Date;
  readonly correlationId: string;
}
