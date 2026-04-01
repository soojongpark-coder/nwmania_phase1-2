import { DisputeState }    from '../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }   from '../../domains/dispute/domain/enums/DisputeReason.enum';
import { TradeState }      from '../../domains/trade/domain/enums/TradeState.enum';
import { IDomainEvent }    from '../../shared/domain/base/DomainEvent';

/**
 * OpenDisputeResponseDto — response returned when a dispute is successfully
 * opened.
 *
 * Contains snapshots of both the newly created Dispute and the updated
 * Trade state so the caller has a complete picture without follow-up queries.
 */
export interface OpenDisputeResponseDto {
  /** The newly created dispute. */
  readonly dispute: {
    readonly disputeId:      string;
    readonly tradeId:        string;
    readonly raisedByUserId: string;
    readonly againstUserId:  string;
    readonly reason:         DisputeReason;
    readonly description:    string;
    readonly state:          DisputeState;
    readonly createdAt:      string;
  };

  /** The trade's updated state after the dispute was raised. */
  readonly trade: {
    readonly tradeId:   string;
    readonly state:     TradeState;
    readonly updatedAt: string;
  };

  /**
   * Domain events collected during this operation.
   * The use case dispatches these after building the DTO.
   */
  readonly pendingEvents: readonly IDomainEvent[];
}
