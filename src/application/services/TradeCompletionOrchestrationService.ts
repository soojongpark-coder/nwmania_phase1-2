import { Result } from '../../shared/domain/result/Result';
import { NotFoundException } from '../../shared/domain/exceptions/ApplicationException';
import { IDomainEvent } from '../../shared/domain/base/DomainEvent';
import { ILogger } from '../../infrastructure/logging/Logger';
import { NULL_LOGGER } from '../../infrastructure/logging/NullLogger';
import { OperationLogger } from '../../infrastructure/logging/OperationLogger';
import { ITradeRepository } from '../../domains/trade/domain/repository/ITradeRepository';
import { TradeId } from '../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { CommitReservedWalletAmountResponseDto } from '../../domains/wallet/application/dtos/CommitReservedWalletAmountResponse.dto';
import { TradeCompletionApplicationEvent } from '../events/TradeCompletionApplicationEvent';
import {
  TradeNotInEscrowException,
  TradeCompletionWalletSettlementFailedException,
  TradeCompletionPersistenceFailedException,
} from '../exceptions/CompleteTradeExceptions';

// ─── I/O types ────────────────────────────────────────────────────────────────

/**
 * Input for the orchestration service.
 * All IDs are pre-validated UUIDs from the controller / use case.
 */
export interface TradeCompletionInput {
  tradeId:       string;
  reservationId: string;
  walletId:      string;
  correlationId: string;
}

/**
 * Internal outcome returned by the orchestration service on success.
 * CompleteTradeUseCase maps this to CompleteTradeResponseDto.
 */
export interface TradeCompletionOutcome {
  tradeId:     string;
  buyerId:     string;
  sellerId:    string;
  completedAt: Date;
  settlement:  CommitReservedWalletAmountResponseDto;
  /**
   * Domain and application events raised during this operation, pulled after
   * all persists completed:
   *   [0] TradeCompleted (domain event, aggregateId = tradeId)
   *   [1] TradeCompletionApplicationEvent (app-level cross-domain summary)
   *
   * Phase 2: pass to EventBus.publishAll(pendingEvents).
   */
  pendingEvents: IDomainEvent[];
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * TradeCompletionOrchestrationService — coordinates the Trade and Wallet domains
 * to complete a trade.
 *
 * ─── Sequence ─────────────────────────────────────────────────────────────────
 *
 *   1. Load and guard the trade — must be IN_ESCROW.
 *   2. Commit (settle) the buyer's wallet reservation.
 *      The reserved amount is permanently removed from the wallet.
 *   3. Call trade.confirmDelivery() — IN_ESCROW → COMPLETED.
 *   4. Persist the trade.
 *   5. Pull domain events from the trade aggregate.
 *   6. Build TradeCompletionApplicationEvent.
 *   7. Return outcome.
 *
 * ─── Compensation model ───────────────────────────────────────────────────────
 *
 *   This service applies a left-to-right compensation model. The two possible
 *   failure points each produce a distinct, typed result so the caller always
 *   receives structured information — never an unhandled exception.
 *
 *   ┌────────────────────────────────────────────────────────────────────────┐
 *   │  Step 2 fails (wallet settlement rejected)                             │
 *   │  ─────────────────────────────────────────────────────────────────────│
 *   │  Cause: CommitReservedWalletAmountUseCase returns a failure.           │
 *   │  Why this is safe: the wallet repo was not modified. The trade is      │
 *   │  untouched and remains IN_ESCROW.                                      │
 *   │  Response: Result.fail(TradeCompletionWalletSettlementFailedException) │
 *   │  HTTP: 422. Caller can diagnose (reservation status, wallet state)     │
 *   │  and retry the full operation.                                         │
 *   └────────────────────────────────────────────────────────────────────────┘
 *
 *   ┌────────────────────────────────────────────────────────────────────────┐
 *   │  Step 4 fails (tradeRepo.save() throws after wallet SETTLED)           │
 *   │  ─────────────────────────────────────────────────────────────────────│
 *   │  Cause: infrastructure error (DB down, connection reset, constraint).  │
 *   │                                                                        │
 *   │  State at failure:                                                     │
 *   │    Wallet — reservation is SETTLED; funds have left the buyer.         │
 *   │    Trade  — still IN_ESCROW in the DB (old snapshot persisted).        │
 *   │                                                                        │
 *   │  Why we cannot reverse the wallet settlement:                          │
 *   │    SETTLED is a terminal reservation state — there is no "un-settle".  │
 *   │    Reversing it requires a new credit (a refund) which is a distinct   │
 *   │    business operation requiring explicit human approval, not an        │
 *   │    automatic in-process compensation.                                  │
 *   │                                                                        │
 *   │  What we do instead (Phase 1):                                         │
 *   │    Catch the DB error and return Result.fail(                          │
 *   │      TradeCompletionPersistenceFailedException                         │
 *   │    ) carrying every field needed for operator reconciliation:           │
 *   │      tradeId, walletId, reservationId, settledAmount, currency,        │
 *   │      originalError. The controller logs this at ERROR level.            │
 *   │    Operators can search for code=TRADE_COMPLETION_PERSISTENCE_FAILED   │
 *   │    and resolve using the bundled reconciliation payload.               │
 *   │                                                                        │
 *   │  Why we do NOT retry the save:                                         │
 *   │    A blind retry risks double-applying a write that actually succeeded │
 *   │    but whose ACK timed out. Safe retry requires idempotency guarantees │
 *   │    from the repository layer, which are not present in Phase 1.        │
 *   │                                                                        │
 *   │  Phase 2 resolution:                                                   │
 *   │    Add an idempotent completion path: if the supplied reservationId is │
 *   │    already SETTLED and the trade is still IN_ESCROW, skip the wallet   │
 *   │    step and drive the trade directly to COMPLETED. The client can      │
 *   │    safely replay the original request after receiving a 500.           │
 *   │  HTTP: 500.                                                            │
 *   └────────────────────────────────────────────────────────────────────────┘
 *
 * ─── Assumptions ──────────────────────────────────────────────────────────────
 *
 *   A1. CommitReservedWalletAmountUseCase is atomic: it either fully persists
 *       the settled wallet or returns a failure — it does not partially write.
 *   A2. tradeRepo.save() is not idempotent in Phase 1. Re-running with the
 *       same aggregate after a failed save is not safe without a retry token.
 *   A3. The caller supplies a reservationId that was created for this specific
 *       trade. Using a reservation from a different trade is a misuse.
 *   A4. There is no cross-repo transaction wrapping wallet + trade persists.
 *       The two stores are independent — consistency is eventual via events
 *       (Phase 2) or operator action (Phase 1).
 *
 * ─── Domain boundaries ────────────────────────────────────────────────────────
 *
 *   Lives in src/application/ — coordinates Trade and Wallet bounded contexts.
 *   Each domain is accessed through its own repository or single-domain use case.
 *   Neither aggregate directly knows about the other.
 */
export class TradeCompletionOrchestrationService {
  constructor(
    private readonly _tradeRepo:     ITradeRepository,
    private readonly _commitUseCase: CommitReservedWalletAmountUseCase,
    private readonly _logger:        ILogger = NULL_LOGGER,
  ) {}

  async execute(
    input: TradeCompletionInput,
  ): Promise<Result<TradeCompletionOutcome>> {

    let log = OperationLogger.create(this._logger, 'trade.complete', input.correlationId);
    log.start({ tradeId: input.tradeId });

    // ─── Step 1: Load and guard the trade ─────────────────────────────────────
    //
    // The trade must be IN_ESCROW — payment was confirmed and funds are held.
    // Any other state (PENDING, IN_PAYMENT, COMPLETED, CANCELLED, …) is rejected
    // before any side effects are applied.

    const trade = await this._tradeRepo.findById(TradeId.from(input.tradeId));

    if (!trade) {
      log.warn('trade.complete: Trade not found', { tradeId: input.tradeId });
      return Result.fail(new NotFoundException('Trade', input.tradeId));
    }

    // Enrich log with tradeId for all subsequent entries.
    log = log.withTradeId(trade.id.value);

    if (trade.state !== TradeState.IN_ESCROW) {
      log.warn('trade.complete: trade not in IN_ESCROW state', {
        tradeState: trade.state,
      });
      return Result.fail(
        new TradeNotInEscrowException(input.tradeId, trade.state),
      );
    }

    // ─── Step 2: Settle the wallet reservation ────────────────────────────────
    //
    // The buyer's reserved amount is permanently removed from their wallet.
    // This is the "finalise payment" step — funds leave the buyer and are
    // ready to be credited to the seller by a downstream event subscriber.
    //
    // ── Failure handling (Compensation A) ────────────────────────────────────
    // If this step fails, the wallet was NOT modified (CommitReservedWallet-
    // AmountUseCase only persists on success — see A1). The trade is untouched
    // and still IN_ESCROW. Return a typed 422 failure — the caller can retry.
    //
    // ── Side effects on success ───────────────────────────────────────────────
    // Internally: wallet.settleReservation() writes a RESERVATION_SETTLED ledger
    // entry and raises WalletReservationSettled on the wallet aggregate.
    // Both are persisted inside the use case before it returns.

    log.step('wallet-settlement-started', {
      walletId:      input.walletId,
      reservationId: input.reservationId,
    });

    const commitResult = await this._commitUseCase.execute({
      walletId:      input.walletId,
      reservationId: input.reservationId,
      correlationId: input.correlationId,
    });

    if (commitResult.isFailure) {
      log.warn('trade.complete: wallet settlement failed', {
        walletId:      input.walletId,
        reservationId: input.reservationId,
        error:         commitResult.error.message,
      });
      // Compensation A: wallet rejected settlement — trade is unchanged.
      return Result.fail(
        new TradeCompletionWalletSettlementFailedException(commitResult.error),
      );
    }

    // Step 2 succeeded. From this line onward the wallet is SETTLED.
    // Any failure in steps 3-4 leaves the system in an inconsistent state.
    const settlement = commitResult.value;

    // ─── Step 3: Complete the trade ───────────────────────────────────────────
    //
    // IN_ESCROW → COMPLETED. Cannot throw: the guard in step 1 already
    // confirmed IN_ESCROW, and ALLOWED_TRANSITIONS permits that move.
    // Raises TradeCompleted on the aggregate (collected, not dispatched yet).

    trade.confirmDelivery(input.correlationId);

    // ─── Step 4: Persist the trade ────────────────────────────────────────────
    //
    // ── COMPENSATION BOUNDARY ─────────────────────────────────────────────────
    //
    // If this save throws, the system is in an ORPHANED state:
    //   Wallet → reservation SETTLED, funds removed.  (IRREVERSIBLE)
    //   Trade  → still IN_ESCROW in the DB.           (NEEDS RECOVERY)
    //
    // We cannot reverse the wallet settlement (see class JSDoc for the full
    // rationale). Instead, we catch the error and return a typed 500 failure
    // carrying the full reconciliation payload.
    //
    // We do NOT retry here (see assumption A2). A blind retry on a failed
    // write can double-apply a write whose ACK was simply lost in transit.
    // Phase 2: add a single idempotent retry at the repo layer.

    try {
      await this._tradeRepo.save(trade);
    } catch (saveError) {
      // Compensation B: surface the orphaned state as a structured failure.
      // Wallet is SETTLED but trade is still IN_ESCROW in the DB —
      // emit an ERROR so operators can reconcile using the payload.
      log.error('trade.complete: persistence failed after wallet settled — reconciliation required', {
        tradeId:       input.tradeId,
        walletId:      input.walletId,
        reservationId: input.reservationId,
        settledAmount: settlement.amount,
        currency:      settlement.currency,
        error:         saveError instanceof Error ? saveError.message : String(saveError),
      });
      return Result.fail(
        new TradeCompletionPersistenceFailedException(
          {
            tradeId:       input.tradeId,
            walletId:      input.walletId,
            reservationId: input.reservationId,
            settledAmount: settlement.amount,
            currency:      settlement.currency,
          },
          saveError instanceof Error ? saveError : new Error(String(saveError)),
        ),
      );
    }

    // ─── Step 5: Pull domain events ───────────────────────────────────────────
    //
    // Pull AFTER the successful save. Events are cleared from the aggregate.
    // Only reached if persistence succeeded — no phantom events on failure.

    const tradeEvents = trade.pullDomainEvents();

    // ─── Step 6: Build application-level event ────────────────────────────────
    //
    // Cross-domain summary for downstream consumers:
    //   - Notification: completion receipts to buyer and seller
    //   - Wallet: credit the seller with the settled amount
    //   - Risk: post-trade evaluation

    const applicationEvent = new TradeCompletionApplicationEvent({
      tradeId:       input.tradeId,
      buyerId:       trade.buyerId,
      sellerId:      trade.sellerId,
      completedAt:   trade.updatedAt,
      walletId:      input.walletId,
      reservationId: input.reservationId,
      settledAmount: settlement.amount,
      currency:      settlement.currency,
      correlationId: input.correlationId,
    });

    // ─── Step 7: Return ───────────────────────────────────────────────────────

    log.success('trade.complete: completed', {
      settledAmount: settlement.amount,
      currency:      settlement.currency,
    });

    return Result.ok({
      tradeId:     input.tradeId,
      buyerId:     trade.buyerId,
      sellerId:    trade.sellerId,
      completedAt: trade.updatedAt,
      settlement,
      pendingEvents: [...tradeEvents, applicationEvent],
    });
  }
}
