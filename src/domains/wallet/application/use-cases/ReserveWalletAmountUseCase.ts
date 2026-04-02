import { v4 as uuidv4 } from 'uuid';
import { IUseCase } from '../../../../shared/application/interfaces/IUseCase';
import { Result } from '../../../../shared/domain/result/Result';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { IWalletRepository } from '../../domain/repository/IWalletRepository';
import { DuplicateReservationReferenceException } from '../exceptions/WalletApplicationExceptions';
import { ReserveWalletAmountRequestDto } from '../dtos/ReserveWalletAmountRequest.dto';
import {
  ReserveWalletAmountResponseDto,
  toReserveWalletAmountResponseDto,
} from '../dtos/ReserveWalletAmountResponse.dto';
import { RequestContext } from '../../../../infrastructure/context/RequestContext';
import { ILogger } from '../../../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../../../infrastructure/logging/OperationLogger';

/**
 * ReserveWalletAmountUseCase — place a hold on a portion of a wallet's funds.
 *
 * ─── What this use case does ──────────────────────────────────────────────────
 *
 *   1. Load the WalletAccount aggregate.
 *   2. Guard against duplicate ACTIVE reservations for the same reference
 *      (idempotency / double-reserve protection).
 *   3. Generate a new reservationId (UUID) and call wallet.reserve().
 *   4. Persist atomically via repo.save() (wallet row + new ledger entry).
 *   5. Return the reservationId in the response — callers MUST persist it
 *      to later commit or release the hold.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)                      — wallet does not exist.
 *   DuplicateReservationReferenceException (409)  — an ACTIVE reservation for
 *       this referenceId + referenceType already exists on the wallet.
 *   InsufficientFundsException (422)              — available < requested amount.
 *   WalletNotOperableException (422)              — wallet is FROZEN or CLOSED.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not validate the referenceId against any other domain (e.g. does not
 *     verify that a tradeId exists in the Trade domain).
 *   - Does not charge the counterparty — that is the Payment domain's concern.
 *   - No payment gateway logic.
 *
 * @example
 * const result = await reserveUseCase.execute({
 *   walletId:      '550e8400-...',
 *   amount:        10_000,
 *   currency:      'KRW',
 *   referenceId:   'trd_xyz',
 *   referenceType: 'trade',
 * });
 *
 * if (result.isFailure) {
 *   // result.error: NotFoundException | DuplicateReservationReferenceException
 *   //             | InsufficientFundsException | WalletNotOperableException
 * }
 *
 * const { reservationId } = result.value; // persist this for later commit/release
 */
export class ReserveWalletAmountUseCase
  implements IUseCase<ReserveWalletAmountRequestDto, ReserveWalletAmountResponseDto>
{
  constructor(
    private readonly _walletRepo: IWalletRepository,
    private readonly _logger:     ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: ReserveWalletAmountRequestDto,
  ): Promise<Result<ReserveWalletAmountResponseDto>> {
    const correlationId = request.correlationId ?? RequestContext.getCorrelationId();
    let log = OperationLogger.create(this._logger, 'wallet.reserve', correlationId)
      .withWalletId(request.walletId);
    log.start({ referenceId: request.referenceId, amount: request.amount, currency: request.currency });

    // ─── 1. Load the wallet ────────────────────────────────────────────────
    const walletId = WalletId.from(request.walletId);
    const wallet   = await this._walletRepo.findById(walletId);

    if (!wallet) {
      log.warn('wallet.reserve: wallet not found', { walletId: request.walletId });
      return Result.fail(new NotFoundException('Wallet', request.walletId));
    }

    // ─── 2. Idempotency guard: one ACTIVE reservation per reference ────────
    //
    // Prevents callers from accidentally creating two holds for the same
    // trade / order by submitting the same request twice. Each logical
    // operation (trade, order, …) should have at most one ACTIVE hold.
    const existingActive = wallet.activeReservations.find(
      (r) =>
        r.referenceId   === request.referenceId &&
        r.referenceType === request.referenceType,
    );

    if (existingActive) {
      return Result.fail(
        new DuplicateReservationReferenceException(
          request.walletId,
          request.referenceId,
          request.referenceType,
          existingActive.id,
        ),
      );
    }

    // ─── 3. Build domain objects ───────────────────────────────────────────
    const amount        = Money.of(request.amount, request.currency);
    const reservationId = uuidv4();
    const expiresAt     = request.expiresAt ? new Date(request.expiresAt) : undefined;

    // ─── 4. Call the domain method ─────────────────────────────────────────
    //
    // Domain can throw InsufficientFundsException or WalletNotOperableException.
    // Both are DomainExceptions — catch and wrap in Result.fail() so the
    // controller receives a typed Result, not an unhandled exception.
    try {
      wallet.reserve(
        reservationId,
        amount,
        { referenceId: request.referenceId, referenceType: request.referenceType },
        expiresAt,
        correlationId,
      );
    } catch (err) {
      if (err instanceof DomainException) {
        return Result.fail(err);
      }
      throw err; // re-throw unexpected errors (bugs, infrastructure failures)
    }

    // ─── 5. Persist atomically ─────────────────────────────────────────────
    //
    // repo.save() writes the wallet row + new ledger entry in one transaction.
    await this._walletRepo.save(wallet);

    // ─── 6. Return ─────────────────────────────────────────────────────────
    log = log.withReservationId(reservationId);
    log.success('wallet.reserve: completed', {
      reservationId,
      availableAfter: wallet.toSnapshot().availableBalance,
      reservedAfter:  wallet.toSnapshot().reservedBalance,
    });
    return Result.ok(toReserveWalletAmountResponseDto(wallet, reservationId));
  }
}
