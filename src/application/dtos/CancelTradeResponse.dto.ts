import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { IDomainEvent } from '../../shared/domain/base/DomainEvent';

/**
 * Response returned by CancelTradeUseCase on success.
 *
 * ─── trade ────────────────────────────────────────────────────────────────────
 *
 *   Snapshot of the trade after it transitioned to CANCELLED. Includes the
 *   state it was cancelled from so the caller and downstream subscribers can
 *   determine whether further cleanup is required.
 *
 * ─── refundOutcome ────────────────────────────────────────────────────────────
 *
 *   Describes the outcome of the refund attempt:
 *
 *   NO_PAYMENT       — no PaymentRequest exists for this trade. The trade was
 *                      cancelled before the buyer initiated payment. No refund
 *                      action is possible or needed.
 *
 *   REFUNDED         — funds were returned to the buyer.
 *                      `amount` and `currency` reflect what was returned.
 *                      `reference` is the reservation ID (MILEAGE) or the PG
 *                      refund transaction ID (EXTERNAL_PG).
 *                      `refundedAt` is an ISO 8601 timestamp.
 *
 *   PROVIDER_PENDING — refund was submitted to a provider but confirmation is
 *                      asynchronous (or is a Phase 1 stub for EXTERNAL_PG).
 *                      The trade is still cancelled. `note` explains what
 *                      operator action is required.
 *
 *   SKIPPED          — a refund was not performed. Reasons include:
 *                      reservation not ACTIVE, wallet/reservation IDs not
 *                      provided, wallet not found, payment method not yet
 *                      supported. This is always non-blocking.
 *                      `reason` explains why.
 *
 * ─── pendingEvents ────────────────────────────────────────────────────────────
 *
 *   Domain and application events raised during this operation:
 *     - TradeCancelled (domain)                    — trade aggregate
 *     - TradeCancellationApplicationEvent (app)    — cross-domain summary
 *
 *   Phase 1: returned for inspection. Phase 2: dispatch via EventBus.publishAll().
 */
export interface CancelTradeResponseDto {
  trade: {
    tradeId:            string;
    state:              TradeState;
    cancelledAt:        Date;
    /** State the trade was in immediately before cancellation. */
    cancelledFromState: TradeState;
    reason:             string;
    buyerId:            string;
    sellerId:           string;
  };
  refundOutcome: RefundOutcome;
  /** Events raised during cancellation, ready for dispatch. */
  pendingEvents: IDomainEvent[];
}

// ─── Refund outcome discriminant ──────────────────────────────────────────────

export type RefundOutcome =
  | RefundOutcomeNoPayment
  | RefundOutcomeRefunded
  | RefundOutcomeProviderPending
  | RefundOutcomeSkipped;

/** No payment record exists for this trade. No refund action possible. */
export interface RefundOutcomeNoPayment {
  readonly status: 'NO_PAYMENT';
}

/** Funds were returned to the buyer. */
export interface RefundOutcomeRefunded {
  readonly status:   'REFUNDED';
  /** The payment method that was refunded. */
  readonly method:   PaymentMethod;
  readonly amount:   number;
  readonly currency: string;
  /**
   * Stable identifier for the refund operation:
   *   MILEAGE     — the wallet reservation ID that was released.
   *   EXTERNAL_PG — the PG refund transaction ID (Phase 2).
   */
  readonly reference:  string;
  /** ISO 8601 timestamp when the refund was processed. */
  readonly refundedAt: string;
}

/** Refund submitted to provider but confirmation is asynchronous (or Phase 1 stub). */
export interface RefundOutcomeProviderPending {
  readonly status: 'PROVIDER_PENDING';
  /** The payment method. */
  readonly method: PaymentMethod;
  /**
   * Human-readable explanation.
   * Phase 1 value for EXTERNAL_PG: "External PG refund is not implemented in Phase 1. …"
   * Phase 2: replace with real async confirmation flow and webhook handling.
   */
  readonly note: string;
}

/** Refund was not performed (non-blocking). */
export interface RefundOutcomeSkipped {
  readonly status: 'SKIPPED';
  /** The payment method. */
  readonly method: PaymentMethod;
  /**
   * Why the refund was not performed.
   * Examples:
   *   - "walletId and reservationId were not provided"
   *   - "WalletReservation not found"
   *   - "reservation is not ACTIVE"
   * The trade was still cancelled — this is informational only.
   */
  readonly reason: string;
}
