import { Result } from '../../shared/domain/result/Result';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { TradeCompletionOrchestrationService } from '../services/TradeCompletionOrchestrationService';
import { CompleteTradeRequestDto } from '../dtos/CompleteTradeRequest.dto';
import { CompleteTradeResponseDto } from '../dtos/CompleteTradeResponse.dto';
import { IEventBus } from '../../shared/domain/events/IEventHandler';

/**
 * CompleteTradeUseCase — entry point for the trade completion flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Extract the correlationId from the current request context (AsyncLocalStorage).
 *   2. Delegate all multi-domain orchestration to TradeCompletionOrchestrationService.
 *   3. Map the internal outcome to the public-facing CompleteTradeResponseDto.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Input validation (controller validates via CompleteTradeRequestSchema).
 *   - Orchestration logic (owned by TradeCompletionOrchestrationService).
 *   - Event dispatch — pendingEvents are returned in the DTO so Phase 2
 *     can call EventBus.publishAll(result.value.pendingEvents).
 *
 * ─── Cross-domain design ──────────────────────────────────────────────────────
 *
 *   Lives in src/application/ because it coordinates Trade and Wallet contexts.
 *   This class is intentionally thin — it is a boundary adapter, not a god class.
 *
 * @example
 * const result = await useCase.execute({
 *   tradeId:       'trade-uuid',
 *   reservationId: 'res-uuid',
 *   walletId:      'wlt-uuid',
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 *
 * // result.value: CompleteTradeResponseDto
 * // Phase 2: await eventBus.publishAll(result.value.pendingEvents);
 */
export class CompleteTradeUseCase {
  constructor(
    private readonly _orchestrationService: TradeCompletionOrchestrationService,
    private readonly _eventBus?:            IEventBus,
    private readonly _logger:              ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: CompleteTradeRequestDto,
  ): Promise<Result<CompleteTradeResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();
    const log = OperationLogger.create(this._logger, 'trade.complete', correlationId)
      .withTradeId(request.tradeId);
    log.start({ reservationId: request.reservationId, walletId: request.walletId });

    const result = await this._orchestrationService.execute({
      tradeId:       request.tradeId,
      reservationId: request.reservationId,
      walletId:      request.walletId,
      correlationId,
    });

    if (result.isFailure) {
      return Result.fail(result.error);
    }

    const { tradeId, buyerId, sellerId, completedAt, settlement, pendingEvents } = result.value;

    const dto: CompleteTradeResponseDto = {
      trade: {
        tradeId,
        state:       TradeState.COMPLETED,
        completedAt,
        buyerId,
        sellerId,
      },
      settlement: {
        walletId:              settlement.walletId,
        reservationId:         settlement.reservationId,
        settledAmount:         settlement.amount,
        currency:              settlement.currency,
        reservedBalanceAfter:  settlement.reservedBalanceAfter,
        availableBalanceAfter: settlement.availableBalanceAfter,
        settledAt:             settlement.settledAt,
      },
      pendingEvents,
    };

    // ─── Dispatch application events (non-critical, fire-and-forget) ────────
    //
    // publishAll() is kicked off AFTER the DTO is built. It is NOT awaited so
    // that a handler error never delays or breaks the HTTP response. Handler
    // errors are isolated by InProcessEventBus; the trade is already committed.
    //
    // Phase 2: replace with an OutboxEventBus whose publish() is part of the
    // same DB transaction, then await here for guaranteed at-least-once delivery.
    log.success('trade.complete: completed', {
      settledAmount: dto.settlement.settledAmount,
      currency:      dto.settlement.currency,
    });

    if (this._eventBus && pendingEvents.length > 0) {
      this._eventBus.publishAll(pendingEvents).catch((err: unknown) => {
        // Infrastructure-level bus failure (e.g. cannot connect to Kafka).
        // Log and continue — the trade is already committed.
        log.error('trade.complete: event bus dispatch failed', {
          error:      err instanceof Error ? err.message : String(err),
          eventCount: pendingEvents.length,
        });
      });
    }

    return Result.ok(dto);
  }
}
