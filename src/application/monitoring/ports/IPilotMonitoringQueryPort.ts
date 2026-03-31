import { TradeState }       from '../../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }    from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { RiskDecision }     from '../../../domains/risk/domain/model/RiskDecision';

/**
 * TradeStateCount — one row of the trade-count-by-state aggregate.
 */
export interface TradeStateCount {
  readonly state: TradeState;
  readonly count: number;
}

/**
 * PaymentStatusCount — one row of the payment-count-by-status aggregate.
 */
export interface PaymentStatusCount {
  readonly status: PaymentStatus;
  readonly count: number;
}

/**
 * IPilotMonitoringQueryPort — aggregate-read contract for the pilot monitoring
 * service.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   The domain repository interfaces (`ITradeRepository`, `IRiskLogRepository`,
 *   etc.) are optimised for use-case read/write patterns — they expose per-entity
 *   lookups, not aggregate counts or full scans. The monitoring service needs
 *   different projections:
 *
 *     - Trade counts grouped by state (requires full scan or COUNT query)
 *     - Payment counts grouped by status (same)
 *     - All risk decisions (IRiskLogRepository has no findAll)
 *
 *   This port isolates those monitoring-specific queries behind a single
 *   interface so that:
 *
 *     1. The domain repository interfaces remain focused and unchanged.
 *     2. The monitoring service is testable with a simple in-test stub.
 *     3. Production can implement the port via efficient COUNT(1) GROUP BY queries
 *        rather than loading every entity into memory.
 *
 * ─── Implementation options ───────────────────────────────────────────────────
 *
 *   Phase 1 (in-memory):
 *     Wrap the existing InMemory repositories. Call `findByState()` for each
 *     TradeState, `findByStatus()` for each PaymentStatus, and use the
 *     `InMemoryRiskLogRepository.all` accessor.
 *
 *   Phase 2 (SQL):
 *     `countTradesByAllStates()` → `SELECT state, COUNT(*) FROM trades GROUP BY state`
 *     `countPaymentsByAllStatuses()` → same pattern for payments
 *     `findAllRiskDecisions()` → `SELECT * FROM risk_decisions ORDER BY decided_at DESC`
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   - All methods are read-only. No side effects.
 *   - Results may be empty arrays — never null/undefined at the array level.
 *   - Implementations MAY return only states/statuses with non-zero counts.
 *     The service handles missing states by defaulting to 0.
 *   - `findAllRiskDecisions()` returns ALL decisions for the purpose of
 *     aggregate counting. Use `limit` to cap memory when the log is large.
 */
export interface IPilotMonitoringQueryPort {
  /**
   * Return the count of trades in each state.
   *
   * Implementations MAY omit states with a count of zero. The monitoring
   * service fills in any missing states with `count: 0`.
   */
  countTradesByAllStates(): Promise<ReadonlyArray<TradeStateCount>>;

  /**
   * Return the count of payment requests in each status.
   *
   * Implementations MAY omit statuses with a count of zero.
   */
  countPaymentsByAllStatuses(): Promise<ReadonlyArray<PaymentStatusCount>>;

  /**
   * Return all risk decisions, newest first.
   *
   * Used for aggregate counting (BLOCK / FLAG / ALLOW) and for building the
   * "recent blocks" debug list. Implementations SHOULD apply a reasonable
   * upper bound (e.g. 10 000) to avoid unbounded memory use in production.
   */
  findAllRiskDecisions(): Promise<ReadonlyArray<RiskDecision>>;
}
