import { v4 as uuidv4 } from 'uuid';
import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { IWalletRepository } from '../../domain/repository/IWalletRepository';
import { ReservationNotActiveException } from '../exceptions/WalletApplicationExceptions';
import { CommitReservedWalletAmountRequestDto } from '../dtos/CommitReservedWalletAmountRequest.dto';
import {
  CommitReservedWalletAmountResponseDto,
  toCommitReservedWalletAmountResponseDto,
} from '../dtos/CommitReservedWalletAmountResponse.dto';
import { RequestContext } from '../../../../infrastructure/context/RequestContext';
import { ILogger } from '../../../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../../../infrastructure/logging/OperationLogger';

/**
 * CommitReservedWalletAmountUseCase — settle a reservation, permanently removing
 * the held funds from the wallet.
 *
 * ─── What "commit" means ──────────────────────────────────────────────────────
 *
 *   Committing (settling) a reservation signals that the operation the hold was
 *   placed for has completed successfully. The reserved amount leaves the wallet
 *   entirely (it is credited to a counterparty in a separate step owned by the
 *   Payment domain — not here).
 *
 *   Balance effect:
 *     reserved  -= amount   (funds removed from wallet)
 *     available  unchanged
 *
 * ─── What this use case does ──────────────────────────────────────────────────
 *
 *   1. Load the WalletAccount aggregate.
 *   2. Locate the reservation inside the aggregate.
 *   3. Guard against double-commit / commit-after-release:
 *      if the reservation is already terminal, return a typed failure instead of
 *      throwing — prevents silent data corruption.
 *   4. Call wallet.settleReservation(), which transitions ACTIVE → SETTLED and
 *      records an immutable ledger entry.
 *   5. Persist atomically via repo.save().
 *   6. Return the settled reservation details.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)             — wallet does not exist.
 *   NotFoundException (404)             — reservationId not found on the wallet.
 *   ReservationNotActiveException (409) — reservation is already SETTLED, RELEASED,
 *                                         or EXPIRED (double-commit / commit-after-release).
 *   WalletNotOperableException (422)    — wallet is CLOSED (settle not permitted).
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not credit the counterparty — Payment domain concern.
 *   - No payment gateway logic.
 *
 * @example
 * const result = await commitUseCase.execute({
 *   walletId:      '550e8400-...',
 *   reservationId: 'res-uuid',
 * });
 *
 * if (result.isFailure) {
 *   // result.error: NotFoundException | ReservationNotActiveException
 * }
 */
export class CommitReservedWalletAmountUseCase
  implements IUseCase<CommitReservedWalletAmountRequestDto, CommitReservedWalletAmountResponseDto>
{
  constructor(
    private readonly _walletRepo: IWalletRepository,
    private readonly _logger:     ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: CommitReservedWalletAmountRequestDto,
  ): Promise<Result<CommitReservedWalletAmountResponseDto>> {
    const correlationId = request.correlationId ?? RequestContext.getCorrelationId();
    const log = OperationLogger.create(this._logger, 'wallet.commit', correlationId)
      .withWalletId(request.walletId)
      .withReservationId(request.reservationId);
    log.start({ reservationId: request.reservationId });

    // ─── 1. Load the wallet ────────────────────────────────────────────────
    const walletId = WalletId.from(request.walletId);
    const wallet   = await this._walletRepo.findById(walletId);

    if (!wallet) {
      log.warn('wallet.commit: wallet not found', {});
      return Result.fail(new NotFoundException('Wallet', request.walletId));
    }

    // ─── 2. Locate the reservation ────────────────────────────────────────
    const reservation = wallet.allReservations.find(
      (r) => r.id === request.reservationId,
    );

    if (!reservation) {
      return Result.fail(
        new NotFoundException('WalletReservation', request.reservationId),
      );
    }

    // ─── 3. Guard: prevent double-commit and commit-after-release ─────────
    //
    // This is the explicit application-layer check. The domain's
    // assertIsActive() is a safety net — but we want a typed Result.fail()
    // with a meaningful code (RESERVATION_NOT_ACTIVE), not an uncaught throw.
    if (!reservation.isActive) {
      return Result.fail(
        new ReservationNotActiveException(request.reservationId, reservation.status),
      );
    }

    // ─── 4. Settle via the domain aggregate ───────────────────────────────

    try {
      wallet.settleReservation(request.reservationId, correlationId);
    } catch (err) {
      if (err instanceof DomainException) {
        return Result.fail(err);
      }
      throw err;
    }

    // ─── 5. Persist atomically ─────────────────────────────────────────────
    await this._walletRepo.save(wallet);

    // ─── 6. Return ─────────────────────────────────────────────────────────
    log.success('wallet.commit: reservation settled', {
      reservedAfter: wallet.toSnapshot().reservedBalance,
    });
    return Result.ok(
      toCommitReservedWalletAmountResponseDto(wallet, request.reservationId),
    );
  }
}
