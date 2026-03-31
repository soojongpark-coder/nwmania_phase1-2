import { Result } from '../../domain/result/Result';

/**
 * Contract for all command use cases (write operations).
 *
 * TCommand — the input DTO / command object
 * TResult  — the success payload type
 * TError   — the failure type (defaults to Error)
 *
 * Usage:
 *   class CreateTradeUseCase implements IUseCase<CreateTradeCommand, TradeDto> {
 *     async execute(cmd: CreateTradeCommand): Promise<Result<TradeDto>> { ... }
 *   }
 */
export interface IUseCase<TCommand, TResult, TError extends Error = Error> {
  execute(command: TCommand): Promise<Result<TResult, TError>>;
}
