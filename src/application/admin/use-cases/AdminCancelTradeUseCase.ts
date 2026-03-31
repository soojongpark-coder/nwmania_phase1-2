import { Result }           from '../../../shared/domain/result/Result';
import { NotFoundException } from '../../../shared/domain/exceptions/ApplicationException';
import { ITradeRepository }  from '../../../domains/trade/domain/repository/ITradeRepository';
import { TradeId }           from '../../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState }        from '../../../domains/trade/domain/enums/TradeState.enum';

/**
 * AdminCancelTradeUseCase — operator-initiated trade cancellation.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Allows an operator to cancel a trade on behalf of the platform — for
 *   example, in response to a user dispute resolution, fraud investigation, or
 *   compliance requirement.
 *
 * ─── Domain rules respected ───────────────────────────────────────────────────
 *
 *   Cancellation is delegated entirely to `Trade.cancel()`. The aggregate
 *   enforces its own transition table: only non-terminal, non-SUSPENDED trades
 *   may be cancelled. Any attempt to cancel a COMPLETED, CANCELLED,
 *   CANCELLED_EXPIRED, or SUSPENDED trade will result in an
 *   `InvalidTradeTransitionException` (HTTP 422) propagated as `Result.fail`.
 *
 *   This use case does NOT short-circuit the domain check — it never reads
 *   `trade.isTerminal` and returns early. All state-machine logic belongs to
 *   the aggregate.
 *
 * ─── Side effects ─────────────────────────────────────────────────────────────
 *
 *   After a successful cancel:
 *   - The trade is persisted in CANCELLED state (optimistic-locking enforced by
 *     the repository).
 *   - A `TradeCancelled` domain event is collected on the aggregate.
 *     Callers that need event dispatch (e.g. Phase 2 event bus) should pull
 *     domain events via `trade.pullDomainEvents()` after calling this use case
 *     — or the infrastructure layer can auto-drain them post-`save`.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   `NotFoundException`              (404) — trade does not exist.
 *   `InvalidTradeTransitionException` (422) — trade is in a non-cancellable state
 *                                             (terminal or SUSPENDED).
 *   `ConcurrencyConflictException`   (409) — optimistic lock conflict on save.
 */

// ─── Command ──────────────────────────────────────────────────────────────────

export interface AdminCancelTradeCommand {
  /** UUID of the trade to cancel. */
  readonly tradeId:       string;
  /** Human-readable reason for the cancellation (stored in the domain event). */
  readonly reason:        string;
  /** ID of the admin user who triggered the cancellation (for audit logging). */
  readonly adminId:       string;
  /** Correlation ID from the originating HTTP request. */
  readonly correlationId: string;
}

// ─── Result DTO ───────────────────────────────────────────────────────────────

export interface AdminCancelTradeResultDto {
  /** UUID of the cancelled trade. */
  readonly tradeId:            string;
  /** The state the trade was in immediately before cancellation. */
  readonly cancelledFromState: TradeState;
  /** The reason supplied by the operator. */
  readonly reason:             string;
  /** ISO 8601 — when the cancellation was recorded (trade.updatedAt). */
  readonly cancelledAt:        string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class AdminCancelTradeUseCase {
  constructor(
    private readonly _tradeRepo: ITradeRepository,
  ) {}

  async execute(
    cmd: AdminCancelTradeCommand,
  ): Promise<Result<AdminCancelTradeResultDto>> {
    // 1. Load aggregate — 404 if not found.
    const trade = await this._tradeRepo.findById(TradeId.from(cmd.tradeId));
    if (!trade) {
      return Result.fail(new NotFoundException('Trade', cmd.tradeId));
    }

    // 2. Capture current state before the domain transition (it becomes
    //    CANCELLED after the call, so we record it here for the response DTO).
    const cancelledFromState = trade.state;

    // 3. Delegate to the domain. The aggregate enforces its own transition rules
    //    and raises a TradeCancelled domain event. If the trade is not in a
    //    cancellable state, InvalidTradeTransitionException is thrown (422).
    try {
      trade.cancel(cmd.reason, cmd.correlationId);
    } catch (err) {
      return Result.fail(err as Error);
    }

    // 4. Persist. Optimistic locking is enforced by the repository.
    await this._tradeRepo.save(trade);

    // 5. Build response DTO.
    return Result.ok({
      tradeId:            trade.id.value,
      cancelledFromState,
      reason:             cmd.reason,
      cancelledAt:        trade.updatedAt.toISOString(),
    });
  }
}
