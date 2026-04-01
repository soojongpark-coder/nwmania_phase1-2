import { RiskDecisionLog }  from '../model/RiskDecisionLog';
import { RiskDecisionType } from '../enums/RiskDecisionType.enum';

/**
 * IRiskDecisionLogRepository — append-only store for detailed risk
 * decision logs with scoring breakdown.
 *
 * Complements the Phase 1 IRiskLogRepository (which stores flat
 * RiskDecision records) with full explainability data.
 *
 * Append-only: no update() or delete(). Every evaluation is preserved
 * for audit, admin inspection, and risk analytics.
 */
export interface IRiskDecisionLogRepository {
  /**
   * Append a new decision log entry.
   * Throws on duplicate logId (idempotency guard).
   */
  save(log: RiskDecisionLog): Promise<void>;

  /** Retrieve a single log entry by its logId. */
  findById(logId: string): Promise<RiskDecisionLog | undefined>;

  /** Retrieve all decision logs for a trade. Ordered by decidedAt ASC. */
  findByTradeId(tradeId: string): Promise<RiskDecisionLog[]>;

  /** Retrieve all decision logs for a buyer. Ordered by decidedAt DESC. */
  findByBuyerId(buyerId: string, limit?: number): Promise<RiskDecisionLog[]>;

  /** Retrieve all decision logs for a seller. Ordered by decidedAt DESC. */
  findBySellerId(sellerId: string, limit?: number): Promise<RiskDecisionLog[]>;

  /**
   * Retrieve decision logs by decision type (ALLOW, FLAG, BLOCK).
   * Useful for admin dashboards filtering by outcome.
   * Ordered by decidedAt DESC.
   */
  findByDecision(decision: RiskDecisionType, limit?: number): Promise<RiskDecisionLog[]>;

  /** Count total logs (for dashboard stats). */
  count(): Promise<number>;
}
