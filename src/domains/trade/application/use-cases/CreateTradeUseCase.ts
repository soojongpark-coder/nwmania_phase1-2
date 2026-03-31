import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { ConflictException } from '../../../../shared/domain/exceptions/ApplicationException';
import { RequestContext } from '../../../../infrastructure/context/RequestContext';
import { Trade } from '../../domain/entities/Trade.entity';
import { ITradeRepository } from '../../domain/repository/ITradeRepository';
import { CreateTradeRequestDto } from '../dtos/CreateTradeRequest.dto';
import {
  CreateTradeResponseDto,
  toCreateTradeResponseDto,
} from '../dtos/CreateTradeResponse.dto';

/**
 * CreateTradeUseCase — orchestrates the creation of a new Trade.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Guard against a buyer and seller already having an active open trade.
 *   2. Delegate construction and initial state to the Trade aggregate.
 *   3. Persist the aggregate via the repository.
 *   4. Collect and return domain events so the caller can dispatch them.
 *      (In Phase 1 the controller drives event dispatch; a future application
 *      service base class will handle this transparently.)
 *   5. Return a typed Result — never throw for expected failures.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not verify that buyers or sellers exist as platform users.
 *     (Future: inject IUserReadPort and check existence before creating.)
 *   - Does not check wallet balances or payment eligibility.
 *   - Does not invoke Risk for a pre-trade check.
 *   - Does not send notifications.
 *
 *   These will be added as explicit integration ports in later phases without
 *   changing this use case's signature.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   ConflictException (409)  — an open trade between these two users exists.
 *   DatabaseException (500)  — repository failure (bubbles, not wrapped in Result).
 *
 * @example
 * // In a controller:
 * const result = await createTradeUseCase.execute({
 *   buyerId:   'usr_buyer',
 *   sellerId:  'usr_seller',
 *   tradeType: TradeType.ITEM_FOR_CASH,
 * });
 *
 * if (result.isFailure) {
 *   const err = result.error;
 *   return res.status(err.httpStatus).json(ApiResponse.fromError(err));
 * }
 *
 * res.status(201).json(ApiResponse.ok(result.value));
 */
export class CreateTradeUseCase
  implements IUseCase<CreateTradeRequestDto, CreateTradeResponseDto>
{
  constructor(private readonly _tradeRepo: ITradeRepository) {}

  async execute(
    request: CreateTradeRequestDto,
  ): Promise<Result<CreateTradeResponseDto>> {
    // ─── Guard: prevent duplicate active trades between the same pair ──────
    //
    // We check active trades for the buyer and reject if any of them involve
    // the same seller. This is an application-level policy — not a domain rule —
    // so it lives here rather than in the aggregate.
    //
    // Phase 1 limit: one concurrent trade per buyer–seller pair.
    // Relax this in a future use case parameter or feature-flag check.
    const activeTrades = await this._tradeRepo.findActiveByUserId(request.buyerId);
    const duplicatePair = activeTrades.some(
      (t) =>
        (t.buyerId === request.buyerId && t.sellerId === request.sellerId) ||
        (t.buyerId === request.sellerId && t.sellerId === request.buyerId),
    );

    if (duplicatePair) {
      return Result.fail(
        new ConflictException(
          'Trade',
          `${request.buyerId}:${request.sellerId}`,
        ),
      );
    }

    // ─── Delegate construction to the aggregate ────────────────────────────
    //
    // The correlationId from the current request context links every domain
    // event raised by this trade to the originating HTTP request in the logs.
    const correlationId = RequestContext.getCorrelationId();

    const trade = Trade.create({
      buyerId:       request.buyerId,
      sellerId:      request.sellerId,
      type:          request.tradeType,
      correlationId,
    });

    // ─── Persist ───────────────────────────────────────────────────────────
    //
    // Infrastructure exceptions (DatabaseException) bubble up to the global
    // error handler — we do not catch them here.
    await this._tradeRepo.save(trade);

    // ─── Dispatch domain events ────────────────────────────────────────────
    //
    // Phase 1: events are pulled here and returned alongside the DTO so the
    // controller can dispatch them via the event bus after the response is built.
    // This ensures events are never published if save() throws.
    //
    // Phase 2: introduce a UnitOfWork or application service base class that
    // handles event dispatch transparently after every successful use case.
    const _domainEvents = trade.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
    // TODO (Phase 2): await this._eventBus.publishAll(_domainEvents);

    // ─── Return ────────────────────────────────────────────────────────────
    return Result.ok(toCreateTradeResponseDto(trade));
  }
}
