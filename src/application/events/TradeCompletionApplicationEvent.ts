import { BaseDomainEvent } from '../../shared/domain/base/DomainEvent';

/**
 * Application-level event raised after a trade is successfully completed.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   This event aggregates the key facts from both the Trade and Wallet domain
 *   events (TradeCompleted + WalletReservationSettled) into a single
 *   cross-domain fact suitable for publication to an external event bus or
 *   message broker.
 *
 *   It carries enough data for subscribers to act without a follow-up DB query:
 *
 *   - Notification service: send completion receipts to buyer and seller.
 *   - Wallet service:       credit the seller's wallet with `settledAmount`.
 *   - Risk service:         trigger post-trade evaluation.
 *
 * ─── Distinction from domain events ──────────────────────────────────────────
 *
 *   Domain events (e.g. "trade.trade.completed") are intra-context signals
 *   raised by aggregates and consumed inside the same bounded context or by
 *   the application orchestration layer.
 *
 *   Application events (this class) are cross-domain facts published outward to
 *   downstream services. They are raised by the application use-case layer after
 *   all domain operations and persists have completed successfully.
 *
 * ─── Phase 1 ──────────────────────────────────────────────────────────────────
 *
 *   Collected and returned in CompleteTradeResponseDto.pendingEvents.
 *   No event bus is wired. Phase 2: dispatch via EventBus.publishAll().
 *
 * ─── Naming ───────────────────────────────────────────────────────────────────
 *
 *   "application.*" prefix distinguishes these from domain events.
 *   eventType = "application.trade.completion"
 */
export class TradeCompletionApplicationEvent extends BaseDomainEvent {
  readonly eventType = 'application.trade.completion';

  /** The buyer who paid for the trade. */
  readonly buyerId: string;

  /** The seller who fulfilled the trade. */
  readonly sellerId: string;

  /** When the trade transitioned to COMPLETED. */
  readonly completedAt: Date;

  /** The buyer's wallet the reservation was settled from. */
  readonly walletId: string;

  /** The wallet reservation that was settled to finalise funds. */
  readonly reservationId: string;

  /** The amount settled, in the smallest currency unit (e.g. 50000 = ₩50,000). */
  readonly settledAmount: number;

  /** ISO 4217 currency code (e.g. "KRW"). */
  readonly currency: string;

  constructor(payload: {
    tradeId:       string;
    buyerId:       string;
    sellerId:      string;
    completedAt:   Date;
    walletId:      string;
    reservationId: string;
    settledAmount: number;
    currency:      string;
    correlationId: string;
  }) {
    super(payload.tradeId, payload.correlationId);
    this.buyerId       = payload.buyerId;
    this.sellerId      = payload.sellerId;
    this.completedAt   = payload.completedAt;
    this.walletId      = payload.walletId;
    this.reservationId = payload.reservationId;
    this.settledAmount = payload.settledAmount;
    this.currency      = payload.currency;
  }
}
