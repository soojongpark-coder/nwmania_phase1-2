import { Result } from '../../domain/result/Result';

/**
 * Contract for all query handlers (read operations).
 *
 * TQuery  — the query parameter object
 * TResult — the response payload type
 * TError  — the failure type (defaults to Error)
 *
 * Queries must not produce side effects.
 *
 * Usage:
 *   class GetTradeByIdHandler implements IQueryHandler<GetTradeByIdQuery, TradeDto> {
 *     async handle(query: GetTradeByIdQuery): Promise<Result<TradeDto>> { ... }
 *   }
 */
export interface IQueryHandler<TQuery, TResult, TError extends Error = Error> {
  handle(query: TQuery): Promise<Result<TResult, TError>>;
}
