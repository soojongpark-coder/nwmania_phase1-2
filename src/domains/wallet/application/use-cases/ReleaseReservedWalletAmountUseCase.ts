import { v4 as uuidv4 } from 'uuid';
import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { IWalletRepository } from '../../domain/repository/IWalletRepository';
import { ReservationNotActiveException } from '../exceptions/WalletApplicationExceptions';
import { ReleaseReservedWalletAmountRequestDto } from '../dtos/ReleaseReservedWalletAmountRequest.dto';
import {
  ReleaseReservedWalletAmountResponseDto,
  toReleaseReservedWalletAmountResponseDto,
} from '../dtos/ReleaseReservedWalletAmountResponse.dto';
import { RequestContext } from '../../../../infrastructure/context/RequestContext';
import { ILogger } from '../../../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../../../infrastructure/logging/OperationLogger';

/**
 * ReleaseReservedWalletAmountUseCase — cancel a reservation, returning the held
 * funds to the wallet's available balance.
 *
 * ─── What "release" means ─────────────────────────────────────────────────────
 *
 *   Releasing a reservation signals that the operation the hold was placed for
 *   has been cancelled or failed. The reserved amount is returned to the wallet's
 *   available balance so the user can spend it elsewhere.
 *
 *   Balance effect:
 *     reserved  -= amount
 *     available += amount
 *
 * ─── What this use case does ──────────────────────────────────────────────────
 *
 *   1. Load the WalletAccount aggregate.
 *   2. Locate the reservation inside the aggregate.
 *   3. Guard against double-release / release-after-commit:
 *      if the reservation is already terminal, return a typed failure instead of
 *      throwing — prevents silent double-refund.
 *   4. Call wallet.releaseReservation(), which transitions ACTIVE → RELEASED and
 *      records an immutable ledger entry.
 *   5. Persist atomically via repo.save().
 *   6. Return the released reservation details.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)             — wallet does not exist.
 *   NotFoundException (404)             — reservationId not found on the wallet.
 *   ReservationNotActiveException (409) — reservation is already SETTLED, RELEASED,
 *                                         or EXPIRED (double-release / release-after-commit).
 *   WalletNotOperableException (422)    — wallet is CLOSED (release not permitted).
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not cancel the associated trade/order — the caller is responsible for
 *     coordinating cross-domain state changes.
 *   - No payment gateway logic.
 *
 * @example
 * const result = await releaseUseCase.execute({
 *   walletId:      '550e8400-...',
 *   reservationId: 'res-uuid',
 * });
 *
 * if (result.isFailure) {
 *   // result.error: NotFoundException | ReservationNotActiveException
 * }
 */
export class ReleaseReservedWalletAmountUseCase
  implements IUseCase<ReleaseReservedWalletAmountRequestDto, ReleaseReservedWalletAmountResponseDto>
{
  constructor(
    private readonly _walletRepo: IWalletRepository,
    private readonly _logger:     ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: ReleaseReservedWalletAmountRequestDto,
  ): Promise<Result<ReleaseReservedWalletAmountResponseDto>> {
    const correlationId = request.correlationId ?? RequestContext.getCorrelationId();
    const log = OperationLogger.create(this._logger, 'wallet.release', correlationId)
      .withWalletId(request.walletId)
      .withReservationId(request.reservationId);
    log.start({ reservationId: request.reservationId });

    // ─── 1. Load the wallet ────────────────────────────────────────────────
    const walletId = WalletId.from(request.walletId);
    const wallet   = await this._walletRepo.findById(walletId);

    if (!wallet) {
      log.warn('wallet.release: wallet not found', {});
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

    // ─── 3. Guard: prevent double-release and release-after-commit ────────
    //
    // Returning funds that have already been returned (or committed) would
    // create a double-refund / negative reserved balance. The domain's
    // assertIsActive() is a safety net; we want a typed Result.fail() here.
    if (!reservation.isActive) {
      return Result.fail(
        new ReservationNotActiveException(request.reservationId, reservation.status),
      );
    }

    // ─── 4. Release via the domain aggregate ──────────────────────────────

    try {
      wallet.releaseReservation(request.reservationId, correlationId);
    } catch (err) {
      if (err instanceof DomainException) {
        return Result.fail(err);
      }
      throw err;
    }

    // ─── 5. Persist atomically ─────────────────────────────────────────────
    await this._walletRepo.save(wallet);

    // ─── 6. Return ─────────────────────────────────────────────────────────
    log.success('wallet.release: reservation released', {
      availableAfter: wallet.toSnapshot().availableBalance,
    });
    return Result.ok(
      toReleaseReservedWalletAmountResponseDto(wallet, request.reservationId),
    );
  }
}
