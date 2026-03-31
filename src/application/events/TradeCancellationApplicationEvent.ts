import { BaseDomainEvent } from '../../shared/domain/base/DomainEvent';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';

/**
 * Application-level event raised after a trade is successfully cancelled.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Aggregates the key facts from the Trade, Payment, and (optionally) Wallet
 *   domains into a single cross-domain fact for publication to an external bus.
 *
 *   It carries enough data for subscribers to act without a follow-up DB query:
 *
 *   - Notification service: send cancellation notice to buyer and seller.
 *   - Risk service:         log cancellation for post-trade evaluation.
 *   - Audit service:        record refund outcome for reconciliation.
 *
 * ─── cancelledFromState ───────────────────────────────────────────────────────
 *
 *   This field is essential for subscribers deciding what cleanup to do:
 *     - IN_ESCROW    → payment was captured; a refund may have been initiated.
 *     - IN_PAYMENT   → payment may still be processing; abort if possible.
 *     - PAYMENT_FAILED/PENDING → no payment to reverse.
 *     - DISPUTED     → dispute resolution team should be notified.
 *
 * ─── refund ───────────────────────────────────────────────────────────────────
 *
 *   Present only when a refund was successfully processed as part of this
 *   cancellation (refundOutcome.status === 'REFUNDED'). Carries enough data for
 *   downstream consumers to confirm the buyer's funds have been unblocked or
 *   returned without making a separate wallet/PG query.
 *
 *   Absent when:
 *     - No payment record exists for the trade (cancelled before payment).
 *     - Refund was SKIPPED (reservation not ACTIVE, IDs not provided, etc.).
 *     - Refund is PROVIDER_PENDING (async PG confirmation — Phase 2).
 *
 * ─── Phase 1 ──────────────────────────────────────────────────────────────────
 *
 *   Collected in CancelTradeResponseDto.pendingEvents.
 *   No event bus is wired. Phase 2: dispatch via EventBus.publishAll().
 */
export class TradeCancellationApplicationEvent extends BaseDomainEvent {
  readonly eventType = 'application.trade.cancellation';

  /** The buyer of the cancelled trade. */
  readonly buyerId: string;

  /** The seller of the cancelled trade. */
  readonly sellerId: string;

  /** When the trade transitioned to CANCELLED. */
  readonly cancelledAt: Date;

  /**
   * The state the trade was in before cancellation.
   * Subscribers use this to decide what compensating actions are needed.
   */
  readonly cancelledFromState: TradeState;

  /** Human-readable cancellation reason provided by the caller. */
  readonly reason: string;

  /**
   * Present when a refund was successfully processed as part of cancellation.
   *
   * Absent when:
   *   - No payment existed (refundOutcome.status === 'NO_PAYMENT')
   *   - Refund was skipped (refundOutcome.status === 'SKIPPED')
   *   - PG confirmation is pending (refundOutcome.status === 'PROVIDER_PENDING')
   */
  readonly refund?: {
    /** The payment method that was refunded. */
    readonly method: PaymentMethod;
    /** Amount returned to the buyer, in the smallest currency unit. */
    readonly amount: number;
    /** ISO 4217 currency code. */
    readonly currency: string;
    /**
     * Stable identifier for the refund:
     *   MILEAGE     — wallet reservation ID that was released.
     *   EXTERNAL_PG — PG refund transaction ID (Phase 2).
     */
    readonly reference: string;
  };

  constructor(payload: {
    tradeId:            string;
    buyerId:            string;
    sellerId:           string;
    cancelledAt:        Date;
    cancelledFromState: TradeState;
    reason:             string;
    correlationId:      string;
    refund?: {
      method:    PaymentMethod;
      amount:    number;
      currency:  string;
      reference: string;
    };
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId            = payload.buyerId;
    this.sellerId           = payload.sellerId;
    this.cancelledAt        = payload.cancelledAt;
    this.cancelledFromState = payload.cancelledFromState;
    this.reason             = payload.reason;
    this.refund             = payload.refund;
  }
}
