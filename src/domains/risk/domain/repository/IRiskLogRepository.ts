import { RiskDecision } from '../model/RiskDecision';

/**
 * IRiskLogRepository — append-only store for risk decisions.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   Risk decisions are immutable audit records. This repository is append-only:
 *   there is no `update()` or `delete()`. Every evaluation is preserved forever
 *   so risk analysts can reconstruct the full decision history for any trade or
 *   user pair.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   Write path:  IRiskCheckService implementations call `save()` after each
 *                decision. Callers (use cases) do not interact with this repo
 *                directly — the service encapsulates logging.
 *
 *   Read path:   Admin / risk-ops tooling queries by tradeId or decisionId.
 *                Phase 2: add findByBuyerId(), findByDateRange(), etc.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   InMemoryRiskLogRepository — Phase 1, in-process store for tests and local dev.
 *   KnexRiskLogRepository     — Phase 2, writes to `risk_decisions` DB table.
 *
 * ─── Atomicity ────────────────────────────────────────────────────────────────
 *
 *   `save()` is fire-and-store. If it fails, the risk check result already
 *   reached the caller. The service must decide whether to treat a log failure
 *   as blocking (strict audit) or non-blocking (best-effort). Phase 1:
 *   InMemoryRiskLogRepository never fails. Phase 2: configure per-environment.
 */
export interface IRiskLogRepository {
  /**
   * Append a new risk decision to the log.
   *
   * @throws DatabaseException on infrastructure failure (Phase 2).
   */
  save(decision: RiskDecision): Promise<void>;

  /**
   * Retrieve all risk decisions associated with a specific trade.
   *
   * Returns an empty array when no decisions exist for the trade.
   * Results are ordered by `decidedAt` ascending (oldest first).
   *
   * Note: for TRADE_INITIATION decisions the tradeId is absent on the log record,
   * so those entries will NOT appear in this result. Use `findById()` with the
   * decisionId to retrieve them directly if needed.
   */
  findByTradeId(tradeId: string): Promise<RiskDecision[]>;

  /**
   * Retrieve a single risk decision by its decisionId.
   * Returns undefined when not found.
   */
  findById(decisionId: string): Promise<RiskDecision | undefined>;
}
