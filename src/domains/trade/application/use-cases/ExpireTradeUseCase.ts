import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { NotFoundException, ConflictException } from '../../../../shared/domain/exceptions/ApplicationException';
import { RequestContext }     from '../../../../infrastructure/context/RequestContext';
import { TradeId }            from '../../domain/value-objects/TradeId.vo';
import { TradeState }         from '../../domain/enums/TradeState.enum';
import { ITradeRepository }   from '../../domain/repository/ITradeRepository';
import { TradeNotExpiredException }   from '../../domain/exceptions/TradeNotExpiredException';
import { TradeExpirationPolicy }      from '../services/TradeExpirationPolicy';
import { IWalletRepository }          from '../../../wallet/domain/repository/IWalletRepository';
import { IWalletReservationRepository } from '../../../wallet/domain/repository/IWalletReservationRepository';
import { WalletId }                   from '../../../wallet/domain/value-objects/WalletId.vo';
import { ExpireTradeRequestDto }      from '../dtos/ExpireTradeRequest.dto';
import {
  ExpireTradeResponseDto,
  toExpireTradeResponseDto,
}                                     from '../dtos/ExpireTradeResponse.dto';

/**
 * ExpireTradeUseCase — expire a trade whose payment window has elapsed.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Enforces the platform's payment-window policy: if a buyer does not complete
 *   payment within the allowed window (default 30 min), the trade is
 *   automatically cancelled and any wallet reservation is released so the
 *   buyer's funds are unblocked.
 *
 *   Intended to be called by:
 *     - A scheduled background job that scans for expired trades.
 *     - An admin endpoint for manual, force-expiration of a specific trade.
 *
 * ─── Domain boundary contract ─────────────────────────────────────────────────
 *
 *   Trade domain:  only `trade.expire()` is called. The Trade aggregate has
 *     no knowledge of wallets, reservations, or payment internals.
 *
 *   Wallet domain: `WalletAccount.releaseReservation()` is called via the
 *     wallet aggregate when an active reservation for the trade exists.
 *     The Wallet has no knowledge of the Trade.
 *
 *   Coordination lives here in the application layer.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   1. Load trade              → NotFoundException (404) if absent.
 *   2. Guard: not terminal     → ConflictException (409) if already CANCELLED,
 *                                CANCELLED_EXPIRED, or COMPLETED.
 *   3. Guard: state expirable  → ConflictException (409) if IN_ESCROW, DISPUTED,
 *                                or SUSPENDED (funds captured or admin-managed).
 *   4. Guard: window elapsed   → TradeNotExpiredException (422) if deadline not
 *                                yet reached (prevents premature expiration).
 *   5. Expire trade aggregate  → trade.expire(correlationId)
 *                                → state PENDING/IN_PAYMENT/PAYMENT_FAILED → CANCELLED_EXPIRED
 *   6. Release wallet hold     → find ACTIVE reservation by tradeId ('trade')
 *                                → if found: load wallet → releaseReservation → save wallet
 *                                → if not found: no-op (no reservation to release)
 *   7. Persist trade           → tradeRepo.save(trade)
 *   8. Pull domain events      → trade.pullDomainEvents() + wallet.pullDomainEvents()
 *   9. Return response DTO.
 *
 * ─── Save ordering ────────────────────────────────────────────────────────────
 *
 *   Wallet is saved first (step 6) so that funds are unblocked before the
 *   trade's terminal state is committed. If `tradeRepo.save` subsequently
 *   throws, the wallet release is committed but the trade is not CANCELLED_EXPIRED.
 *   A Phase 3 outbox / saga will compensate this partial-failure scenario.
 *
 *   Trade is saved second (step 7) so that the terminal state persists
 *   atomically after the wallet update.
 *
 * ─── Idempotency note ─────────────────────────────────────────────────────────
 *
 *   If called twice for the same trade (e.g. background job retry after a
 *   transient DB error), the second call hits the "not terminal" guard and
 *   returns ConflictException. This is safe — the first call already succeeded.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)           — trade not found.
 *   ConflictException (409)           — trade already in a terminal state.
 *   ConflictException (409)           — trade in a non-expirable state (escrow/dispute/suspend).
 *   TradeNotExpiredException (422)    — payment window has not yet elapsed.
 *   InvalidTradeTransitionException (422) — internal invariant (should not occur in normal flow).
 *   DatabaseException (500)           — repository failure (bubbles).
 *
 * @example
 * const result = await expireTradeUseCase.execute({ tradeId: 'some-uuid' });
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 * // result.value.tradeState                  === TradeState.CANCELLED_EXPIRED
 * // result.value.walletReservationReleased   === true | false
 */
export class ExpireTradeUseCase
  implements IUseCase<ExpireTradeRequestDto, ExpireTradeResponseDto>
{
  constructor(
    private readonly _tradeRepo:       ITradeRepository,
    private readonly _walletRepo:      IWalletRepository,
    private readonly _reservationRepo: IWalletReservationRepository,
    private readonly _policy:          TradeExpirationPolicy,
  ) {}

  async execute(
    request: ExpireTradeRequestDto,
  ): Promise<Result<ExpireTradeResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();

    // ─── Step 1: Load trade ──────────────────────────────────────────────────
    const tradeId = TradeId.from(request.tradeId);
    const trade   = await this._tradeRepo.findById(tradeId);

    if (!trade) {
      return Result.fail(new NotFoundException('Trade', request.tradeId));
    }

    // ─── Step 2: Guard — not already terminal ────────────────────────────────
    //
    // Handles both idempotent re-runs and logically impossible requests.
    if (trade.isTerminal) {
      return Result.fail(
        new ConflictException(
          'Trade',
          `trade "${request.tradeId}" is already in terminal state "${trade.state}" ` +
            `and cannot be expired`,
        ),
      );
    }

    // ─── Step 3: Guard — state must be expirable ─────────────────────────────
    //
    // Rejects non-expirable states (IN_ESCROW, DISPUTED, SUSPENDED) with a clear
    // message. These states require a different resolution path.
    if (!this._policy.isExpirable(trade)) {
      return Result.fail(
        new ConflictException(
          'Trade',
          `trade "${request.tradeId}" is in state "${trade.state}" which is not ` +
            `eligible for automatic expiration; only PENDING, IN_PAYMENT, and ` +
            `PAYMENT_FAILED trades may be expired`,
        ),
      );
    }

    // ─── Step 4: Guard — expiry deadline must have passed ────────────────────
    //
    // Prevents premature expiration. The trade carries its own expiresAt
    // timestamp (set at creation time by TradeExpirationPolicy.computeExpiresAt).
    const now = new Date();
    if (!this._policy.isExpired(trade, now)) {
      return Result.fail(new TradeNotExpiredException(request.tradeId, trade.expiresAt));
    }

    // ─── Step 5: Expire the trade ─────────────────────────────────────────────
    //
    // Capture the pre-expiry state for the response DTO and domain event.
    const expiredFromState = trade.state as TradeState;
    trade.expire(correlationId);

    // ─── Step 6: Release wallet reservation (if any) ─────────────────────────
    //
    // Find any ACTIVE reservation associated with this trade. In the standard
    // flow, a reservation is created when the buyer initiates payment
    // (PENDING → IN_PAYMENT). For a PENDING trade that expired before payment
    // initiation, no reservation exists — that is a valid no-op case.
    //
    // referenceType: 'trade' matches the value used by the Payment domain
    // when creating reservations via WalletAccount.reserve().
    const reservations = await this._reservationRepo.findByReference(
      request.tradeId,
      'trade',
    );
    const activeReservation = reservations.find((r) => r.isActive) ?? null;

    let releasedReservationId: string | null = null;

    if (activeReservation) {
      // Load the wallet that holds the reservation.
      const wallet = await this._walletRepo.findById(
        WalletId.from(activeReservation.walletId),
      );

      if (wallet) {
        // Release the hold: reserved funds return to the buyer's available balance.
        wallet.releaseReservation(activeReservation.id, correlationId);

        // Persist wallet (step 6 save) — wallet-first ordering (see class doc).
        await this._walletRepo.save(wallet);

        releasedReservationId = activeReservation.id;

        // Pull wallet events for future event-bus dispatch.
        // TODO (Phase 2): await eventBus.publishAll(wallet.pullDomainEvents());
        const _walletEvents = wallet.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
      }
    }

    // ─── Step 7: Persist trade ────────────────────────────────────────────────
    //
    // Trade is saved after the wallet so that the terminal state is committed
    // only when the reservation release is already durable (see class doc).
    await this._tradeRepo.save(trade);

    // ─── Step 8: Pull trade domain events ────────────────────────────────────
    //
    // Pull after all persists succeed.
    // TODO (Phase 2): await eventBus.publishAll(tradeEvents);
    const _tradeEvents = trade.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars

    // ─── Step 9: Return ───────────────────────────────────────────────────────
    return Result.ok(
      toExpireTradeResponseDto(trade, expiredFromState, releasedReservationId),
    );
  }
}
