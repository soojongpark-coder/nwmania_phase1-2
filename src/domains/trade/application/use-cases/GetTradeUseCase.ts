import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { TradeId } from '../../domain/value-objects/TradeId.vo';
import { ITradeRepository } from '../../domain/repository/ITradeRepository';
import { GetTradeRequestDto } from '../dtos/GetTradeRequest.dto';
import {
  GetTradeResponseDto,
  toGetTradeResponseDto,
} from '../dtos/GetTradeResponse.dto';

/**
 * GetTradeUseCase — fetches a single Trade by ID and returns its current state.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse and validate the tradeId into a typed `TradeId` value object.
 *   2. Load the aggregate from the repository.
 *   3. Return a typed Result — NotFoundException (404) when not found, never
 *      throw for expected failures.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not apply authorisation (future: check that the requesting user is
 *     a participant in the trade before returning it).
 *   - Does not load related state history (see a future GetTradeHistoryUseCase).
 *   - Does not modify any state — this is a pure read operation.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)  — no trade exists with the given ID.
 *   DatabaseException (500)  — repository failure (bubbles, not wrapped in Result).
 *
 * @example
 * const result = await getTradeUseCase.execute({ tradeId: '550e8400-...' });
 *
 * if (result.isFailure) {
 *   // result.error is NotFoundException
 *   return res.status(result.error.httpStatus).json(...);
 * }
 *
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class GetTradeUseCase
  implements IUseCase<GetTradeRequestDto, GetTradeResponseDto>
{
  constructor(private readonly _tradeRepo: ITradeRepository) {}

  async execute(
    request: GetTradeRequestDto,
  ): Promise<Result<GetTradeResponseDto>> {
    // ─── Parse the string ID into the domain value object ──────────────────
    //
    // GetTradeRequestSchema guarantees the string is a valid UUID before the
    // use case is called, so TradeId.from() will not throw here.
    const tradeId = TradeId.from(request.tradeId);

    // ─── Load from repository ──────────────────────────────────────────────
    const trade = await this._tradeRepo.findById(tradeId);

    if (!trade) {
      return Result.fail(new NotFoundException('Trade', request.tradeId));
    }

    // ─── Return ────────────────────────────────────────────────────────────
    return Result.ok(toGetTradeResponseDto(trade));
  }
}
