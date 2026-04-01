/**
 * RiskCheckTrigger — identifies the operation that triggered a risk evaluation.
 *
 * Used in RiskCheckRequest and persisted in RiskDecision so each log entry is
 * self-describing without needing to join other tables.
 *
 * ─── Phase 1 triggers ─────────────────────────────────────────────────────────
 *
 *   TRADE_INITIATION  — buyer submits a new trade request (InitiateBuyRequestUseCase).
 *                       Checked BEFORE the trade aggregate is created, so no
 *                       tradeId is available in the request at this point.
 *
 *   PAYMENT_PROCESSING — payment capture is about to execute (ProcessPaymentUseCase).
 *                        Phase 1: not yet wired; reserved for Phase 2.
 *
 * ─── Phase 2 additions ────────────────────────────────────────────────────────
 *
 *   Add new values here as new integration points are identified:
 *     TRADE_COMPLETION  — delivery confirmation (large-value trades)
 *     DISPUTE_RAISED    — buyer raises a dispute
 *     BULK_TRANSFER     — operator performs a bulk wallet operation
 *
 *   Each new trigger needs a corresponding check call in the relevant use case.
 *   No changes to IRiskCheckService, RiskDecision, or the log repository.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value ('TRADE_INITIATION', …) — not an ordinal.
 */
export enum RiskCheckTrigger {
  /**
   * A buyer is initiating a new trade.
   * Wired in: InitiateBuyRequestUseCase (Phase 1).
   * The tradeId is NOT available at check time — the trade is created only
   * if this check returns ALLOW or FLAG.
   */
  TRADE_INITIATION = 'TRADE_INITIATION',

  /**
   * Payment capture is about to execute.
   * Wired in: ProcessPaymentUseCase (Phase 3).
   */
  PAYMENT_PROCESSING = 'PAYMENT_PROCESSING',

  /**
   * An account listing is being created or verified.
   * Wired in: account listing creation flow (Phase 3).
   * Checked BEFORE the AccountListing aggregate is created.
   */
  ACCOUNT_LISTING_CREATION = 'ACCOUNT_LISTING_CREATION',
}
