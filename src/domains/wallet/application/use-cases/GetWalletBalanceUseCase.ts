import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { IWalletRepository } from '../../domain/repository/IWalletRepository';
import { GetWalletBalanceRequestDto } from '../dtos/GetWalletBalanceRequest.dto';
import {
  GetWalletBalanceResponseDto,
  toGetWalletBalanceResponseDto,
} from '../dtos/GetWalletBalanceResponse.dto';

/**
 * GetWalletBalanceUseCase — fetches a wallet's current balance and status.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse the validated walletId string into a typed `WalletId` value object.
 *   2. Load the WalletAccount aggregate from the repository.
 *   3. Return a typed Result — NotFoundException (404) when the wallet is not
 *      found; never throw for expected failures.
 *
 * ─── Why load the full aggregate instead of using getBalance()? ───────────────
 *
 *   The response DTO includes `userId`, `currency`, `status`, `createdAt`, and
 *   `updatedAt` in addition to the balance figures. Loading the full aggregate
 *   provides all of these in a single repository call.
 *
 *   If the response DTO were narrowed to only balance figures in a future
 *   optimisation, switch to `repo.getBalance()` + `repo.getStatus()` to avoid
 *   loading the reservations list.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not apply authorisation (future: verify the requesting user owns the
 *     wallet before returning balances).
 *   - Does not return individual reservation details (separate endpoint).
 *   - Does not modify any state — this is a pure read operation.
 *   - No trade integration — the balance is the raw wallet balance, not filtered
 *     by trade state.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)  — no wallet exists with the given ID.
 *   DatabaseException (500)  — repository failure (bubbles, not wrapped in Result).
 *
 * @example
 * const result = await getWalletBalanceUseCase.execute({ walletId: '550e8400-...' });
 *
 * if (result.isFailure) {
 *   // result.error is NotFoundException
 *   return res.status(result.error.httpStatus).json(...);
 * }
 *
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class GetWalletBalanceUseCase
  implements IUseCase<GetWalletBalanceRequestDto, GetWalletBalanceResponseDto>
{
  constructor(private readonly _walletRepo: IWalletRepository) {}

  async execute(
    request: GetWalletBalanceRequestDto,
  ): Promise<Result<GetWalletBalanceResponseDto>> {
    // ─── Parse the string ID into the domain value object ──────────────────
    //
    // GetWalletBalanceRequestSchema guarantees the string is a valid UUID
    // before the use case is called, so WalletId.from() will not throw.
    const walletId = WalletId.from(request.walletId);

    // ─── Load from repository ──────────────────────────────────────────────
    const wallet = await this._walletRepo.findById(walletId);

    if (!wallet) {
      return Result.fail(new NotFoundException('Wallet', request.walletId));
    }

    // ─── Return ────────────────────────────────────────────────────────────
    return Result.ok(toGetWalletBalanceResponseDto(wallet));
  }
}
