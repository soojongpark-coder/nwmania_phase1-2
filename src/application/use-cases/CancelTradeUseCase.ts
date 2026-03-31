import { Result } from '../../shared/domain/result/Result';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { TradeCancellationOrchestrationService } from '../services/TradeCancellationOrchestrationService';
import { CancelTradeRequestDto } from '../dtos/CancelTradeRequest.dto';
import { CancelTradeResponseDto } from '../dtos/CancelTradeResponse.dto';
import { IEventBus } from '../../shared/domain/events/IEventHandler';

/**
 * CancelTradeUseCase — entry point for the trade cancellation flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Extract correlationId from the current request context.
 *   2. Delegate multi-domain orchestration to TradeCancellationOrchestrationService.
 *   3. Map the internal outcome to CancelTradeResponseDto.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Input validation (controller validates via CancelTradeRequestSchema).
 *   - Orchestration logic (owned by TradeCancellationOrchestrationService).
 *   - Refund dispatch (owned by TradeRefundDispatcher via the orchestration service).
 *   - Event dispatch — pendingEvents returned in DTO for Phase 2 dispatch.
 *
 * @example
 * const result = await useCase.execute({
 *   tradeId: 'trade-uuid',
 *   reason:  'Buyer requested cancellation',
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 * // Phase 2: await eventBus.publishAll(result.value.pendingEvents);
 */
export class CancelTradeUseCase {
  constructor(
    private readonly _orchestrationService: TradeCancellationOrchestrationService,
    private readonly _eventBus?:            IEventBus,
    private readonly _logger:              ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: CancelTradeRequestDto,
  ): Promise<Result<CancelTradeResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();
    const log = OperationLogger.create(this._logger, 'trade.cancel', correlationId)
      .withTradeId(request.tradeId);
    log.start({ reason: request.reason });

    const result = await this._orchestrationService.execute({
      tradeId:       request.tradeId,
      reason:        request.reason,
      correlationId,
      walletId:      request.walletId,
      reservationId: request.reservationId,
    });

    if (result.isFailure) {
      return Result.fail(result.error);
    }

    const {
      tradeId,
      buyerId,
      sellerId,
      cancelledAt,
      cancelledFromState,
      reason,
      refundOutcome,
      pendingEvents,
    } = result.value;

    const dto: CancelTradeResponseDto = {
      trade: {
        tradeId,
        state:              TradeState.CANCELLED,
        cancelledAt,
        cancelledFromState,
        reason,
        buyerId,
        sellerId,
      },
      refundOutcome,
      pendingEvents,
    };

    // ─── Dispatch application events (non-critical, fire-and-forget) ────────
    //
    // publishAll() is kicked off AFTER the DTO is built. It is NOT awaited so
    // that a handler error never delays or breaks the HTTP response. Handler
    // errors are isolated by InProcessEventBus; the trade is already committed.
    log.success('trade.cancel: completed', {
      cancelledFromState: dto.trade.cancelledFromState,
      refundStatus:       dto.refundOutcome.status,
    });

    if (this._eventBus && pendingEvents.length > 0) {
      this._eventBus.publishAll(pendingEvents).catch((err: unknown) => {
        log.error('trade.cancel: event bus dispatch failed', {
          error:      err instanceof Error ? err.message : String(err),
          eventCount: pendingEvents.length,
        });
      });
    }

    return Result.ok(dto);
  }
}
