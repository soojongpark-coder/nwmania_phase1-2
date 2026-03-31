import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { IDomainEvent } from '../../shared/domain/base/DomainEvent';

/**
 * Response returned by CompleteTradeUseCase on success.
 *
 * ─── trade ────────────────────────────────────────────────────────────────────
 *
 *   Snapshot of the trade after it transitioned to COMPLETED. This state is
 *   terminal — no further transitions are possible.
 *
 * ─── settlement ───────────────────────────────────────────────────────────────
 *
 *   Result of committing (settling) the buyer's wallet reservation. The reserved
 *   amount has been permanently removed from the buyer's wallet. Crediting the
 *   seller is a separate step handled by a downstream subscriber.
 *
 * ─── pendingEvents ────────────────────────────────────────────────────────────
 *
 *   Domain and application events raised during this operation, collected after
 *   all persists completed:
 *     - TradeCompleted (domain)                  — trade aggregate
 *     - TradeCompletionApplicationEvent (app)    — cross-domain summary
 *
 *   Phase 1: returned in the DTO so callers can inspect them.
 *   Phase 2: pass to EventBus.publishAll(pendingEvents).
 */
export interface CompleteTradeResponseDto {
  trade: {
    tradeId:     string;
    state:       TradeState;
    completedAt: Date;
    buyerId:     string;
    sellerId:    string;
  };
  settlement: {
    walletId:              string;
    reservationId:         string;
    /** Amount settled, in the smallest currency unit. */
    settledAmount:         number;
    currency:              string;
    reservedBalanceAfter:  number;
    availableBalanceAfter: number;
    /** ISO 8601 timestamp. */
    settledAt:             string;
  };
  /**
   * Events raised during trade completion, ready for dispatch.
   * Ordered: domain events first, application event last.
   */
  pendingEvents: IDomainEvent[];
}
