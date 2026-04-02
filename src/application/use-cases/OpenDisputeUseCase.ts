import { Result }                from '../../shared/domain/result/Result';
import { IDomainEvent }          from '../../shared/domain/base/DomainEvent';
import { NotFoundException }     from '../../shared/domain/exceptions/ApplicationException';
import { ConflictException }     from '../../shared/domain/exceptions/ApplicationException';
import { ForbiddenException }    from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext }        from '../../infrastructure/context/RequestContext';
import { ILogger }               from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }           from '../../infrastructure/logging/NullLogger';
import { OperationLogger }       from '../../infrastructure/logging/OperationLogger';
import { IEventBus }             from '../../shared/domain/events/IEventHandler';

import { TradeId }               from '../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState }            from '../../domains/trade/domain/enums/TradeState.enum';
import { ITradeRepository }      from '../../domains/trade/domain/repository/ITradeRepository';

import { Dispute }               from '../../domains/dispute/domain/entities/Dispute.entity';
import { DisputeState }          from '../../domains/dispute/domain/enums/DisputeState.enum';
import { IDisputeRepository }    from '../../domains/dispute/domain/repository/IDisputeRepository';

import { OpenDisputeRequestDto }  from '../dtos/OpenDisputeRequest.dto';
import { OpenDisputeResponseDto } from '../dtos/OpenDisputeResponse.dto';

/**
 * States from which a dispute may be raised.
 * Matches the Trade entity's transition table for DISPUTED.
 */
const DISPUTABLE_STATES: ReadonlySet<TradeState> = new Set([
  TradeState.IN_ESCROW,
  TradeState.WAITING_SELLER,
]);

/**
 * OpenDisputeUseCase — opens a dispute for an eligible trade.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   1. Load the trade, verify it exists and is in a disputable state.
 *   2. Verify the raiser is a participant (buyer or seller) of the trade.
 *   3. Check no active dispute already exists for this trade.
 *   4. Transition the trade to DISPUTED (Trade.raiseDispute).
 *   5. Create the Dispute aggregate (Dispute.raise).
 *   6. Persist both aggregates.
 *   7. Collect domain events and return response DTO.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Wallet/payment actions (no refunds, holds, or releases)
 *   - Notification dispatch (Phase 3+)
 *   - Admin assignment (happens later via startReview)
 *
 * ─── Cross-domain coordination ──────────────────────────────────────────────
 *
 *   This use case writes to both Trade and Dispute repositories in a single
 *   flow. In production, these should be wrapped in a transaction or use
 *   eventual consistency via events. For Phase 3, sequential saves suffice.
 */
export class OpenDisputeUseCase {
  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _disputeRepo: IDisputeRepository,
    private readonly _eventBus?:   IEventBus,
    private readonly _logger:      ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: OpenDisputeRequestDto,
  ): Promise<Result<OpenDisputeResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();
    let log = OperationLogger.create(this._logger, 'dispute.open', correlationId)
      .withTradeId(request.tradeId);
    log.start({ raisedBy: request.raisedByUserId, reason: request.reason });

    // ─── 1. Load trade ──────────────────────────────────────────────────

    const trade = await this._tradeRepo.findById(TradeId.from(request.tradeId));
    if (!trade) {
      return Result.fail(new NotFoundException('Trade', request.tradeId));
    }

    // ─── 2. Validate trade state ────────────────────────────────────────

    if (!DISPUTABLE_STATES.has(trade.state)) {
      return Result.fail(new ConflictException(
        'Trade',
        `Trade "${request.tradeId}" is in state ${trade.state} and cannot be disputed. ` +
        `Disputes can only be raised on trades in ${[...DISPUTABLE_STATES].join(' or ')}.`,
      ));
    }

    // ─── 3. Validate raiser is a participant ────────────────────────────

    const isParticipant =
      request.raisedByUserId === trade.buyerId ||
      request.raisedByUserId === trade.sellerId;

    if (!isParticipant) {
      return Result.fail(new ForbiddenException(
        `User "${request.raisedByUserId}" is not a participant of trade "${request.tradeId}".`,
      ));
    }

    // Determine the other party.
    const againstUserId = request.raisedByUserId === trade.buyerId
      ? trade.sellerId
      : trade.buyerId;

    // ─── 4. Check for existing active dispute ───────────────────────────

    const hasActive = await this._disputeRepo.existsActiveForTrade(request.tradeId);
    if (hasActive) {
      return Result.fail(new ConflictException(
        'Dispute',
        `An active dispute already exists for trade "${request.tradeId}".`,
      ));
    }

    // ─── 5. Transition trade to DISPUTED ────────────────────────────────

    trade.raiseDispute(request.raisedByUserId, request.description, correlationId);

    // ─── 6. Create dispute aggregate ────────────────────────────────────

    const dispute = Dispute.raise({
      tradeId:        request.tradeId,
      raisedByUserId: request.raisedByUserId,
      againstUserId,
      reason:         request.reason,
      description:    request.description,
      correlationId,
    });

    // Enrich log with dispute and trade IDs.
    log = log.withDisputeId(dispute.id.value);

    // ─── 7. Persist both ────────────────────────────────────────────────

    await this._tradeRepo.save(trade);
    await this._disputeRepo.save(dispute);

    // ─── 8. Collect events ──────────────────────────────────────────────

    const pendingEvents: IDomainEvent[] = [
      ...trade.pullDomainEvents(),
      ...dispute.pullDomainEvents(),
    ];

    // ─── 9. Build response ──────────────────────────────────────────────

    const dto: OpenDisputeResponseDto = {
      dispute: {
        disputeId:      dispute.id.value,
        tradeId:        dispute.tradeId,
        raisedByUserId: dispute.raisedByUserId,
        againstUserId:  dispute.againstUserId,
        reason:         dispute.reason,
        description:    dispute.description,
        state:          dispute.state,
        createdAt:      dispute.createdAt.toISOString(),
      },
      trade: {
        tradeId:   trade.id.value,
        state:     trade.state,
        updatedAt: trade.updatedAt.toISOString(),
      },
      pendingEvents,
    };

    log.success('dispute.open: completed', {
      disputeId:   dto.dispute.disputeId,
      tradeState:  dto.trade.state,
    });

    // ─── 10. Fire events (non-blocking) ─────────────────────────────────

    if (this._eventBus && pendingEvents.length > 0) {
      this._eventBus.publishAll(pendingEvents).catch((err: unknown) => {
        log.error('dispute.open: event bus dispatch failed', {
          error:      err instanceof Error ? err.message : String(err),
          eventCount: pendingEvents.length,
        });
      });
    }

    return Result.ok(dto);
  }
}
