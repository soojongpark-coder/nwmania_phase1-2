import { DisputeState }       from '../../domains/dispute/domain/enums/DisputeState.enum';
import { TradeState }         from '../../domains/trade/domain/enums/TradeState.enum';
import { ResolutionOutcome }  from './ResolveDisputeRequest.dto';
import { IDomainEvent }       from '../../shared/domain/base/DomainEvent';

/**
 * Describes the trade-level impact of the dispute resolution.
 *
 *   COMPLETED  — trade moved to COMPLETED (seller_favor)
 *   CANCELLED  — trade moved to CANCELLED (buyer_favor, cancel_trade)
 *   UNCHANGED  — trade state not modified (manual_review_complete)
 *
 * Extension point: future outcomes may add PARTIAL_REFUND, ESCALATED, etc.
 */
export type TradeImpact =
  | { readonly status: 'COMPLETED'; readonly tradeState: TradeState.COMPLETED }
  | { readonly status: 'CANCELLED'; readonly tradeState: TradeState.CANCELLED; readonly cancelReason: string }
  | { readonly status: 'UNCHANGED'; readonly tradeState: TradeState };

/**
 * Describes the settlement action that should follow this resolution.
 *
 * The use case does NOT execute these actions — it records the intent
 * so the application layer can orchestrate wallet/payment settlement
 * in a subsequent step. This is the extension point for Phase 3+.
 *
 *   REFUND_BUYER       — buyer should receive a full refund
 *   RELEASE_TO_SELLER  — escrowed funds should be released to seller
 *   NO_SETTLEMENT      — no financial action required
 *   PENDING_MANUAL     — settlement requires manual admin action
 */
export type SettlementIntent =
  | 'REFUND_BUYER'
  | 'RELEASE_TO_SELLER'
  | 'NO_SETTLEMENT'
  | 'PENDING_MANUAL';

/**
 * ResolveDisputeResponseDto — response returned when a dispute is
 * successfully resolved.
 */
export interface ResolveDisputeResponseDto {
  /** The resolved dispute. */
  readonly dispute: {
    readonly disputeId:   string;
    readonly tradeId:     string;
    readonly state:       DisputeState;
    readonly outcome:     ResolutionOutcome;
    readonly resolvedBy:  string;
    readonly reason:      string;
    readonly resolvedAt:  string;
  };

  /** The trade-level impact of the resolution. */
  readonly tradeImpact: TradeImpact;

  /**
   * The intended settlement action.
   * Not yet executed — serves as instruction for the settlement layer.
   */
  readonly settlementIntent: SettlementIntent;

  /** Domain events collected during this operation. */
  readonly pendingEvents: readonly IDomainEvent[];
}
