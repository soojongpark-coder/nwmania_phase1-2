import { ApplicationException } from '../../shared/domain/exceptions/ApplicationException';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';

/**
 * Application-layer exceptions for the trade cancellation flow.
 *
 * These are raised by TradeCancellationOrchestrationService when an expected
 * failure occurs. Wrapped in Result.fail() — never thrown uncaught.
 *
 * ─── Exception map ────────────────────────────────────────────────────────────
 *
 *   TradeCancellationNotAllowedException  409 — trade is in a non-cancellable state
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The trade cannot be cancelled from its current state.
 *
 * HTTP 409 Conflict.
 *
 * ─── Cancellable states ───────────────────────────────────────────────────────
 *
 *   PENDING, IN_PAYMENT, PAYMENT_FAILED, IN_ESCROW, DISPUTED.
 *
 * ─── Non-cancellable states ───────────────────────────────────────────────────
 *
 *   COMPLETED  — terminal. The trade is done; use a dispute or refund process.
 *   CANCELLED  — already cancelled; duplicate call.
 *   SUSPENDED  — the domain's ALLOWED_TRANSITIONS table does not permit
 *                SUSPENDED → CANCELLED. A suspended trade must first be
 *                resolved (resumed to PENDING or IN_ESCROW) by the Risk domain
 *                before it can be cancelled. Note: the Trade.cancel() JSDoc
 *                lists SUSPENDED as cancellable, but this contradicts the
 *                transition table — the table is the authoritative source.
 *
 * ─── Common causes ────────────────────────────────────────────────────────────
 *
 *   - Duplicate cancellation request (CANCELLED already).
 *   - Race condition: trade was completed concurrently (COMPLETED).
 *   - Caller attempting to cancel a risk-suspended trade directly (SUSPENDED).
 */
export class TradeCancellationNotAllowedException extends ApplicationException {
  readonly code       = 'TRADE_CANCELLATION_NOT_ALLOWED';
  readonly httpStatus = 409;

  constructor(tradeId: string, currentState: TradeState) {
    super(
      `Trade "${tradeId}" cannot be cancelled from state "${currentState}". ` +
        `Cancellation is permitted from: PENDING, IN_PAYMENT, PAYMENT_FAILED, ` +
        `IN_ESCROW, DISPUTED. ` +
        `SUSPENDED trades must be resumed first. ` +
        `COMPLETED and CANCELLED trades are terminal.`,
    );
  }
}
