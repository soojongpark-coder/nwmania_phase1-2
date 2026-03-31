import { Result }            from '../../../shared/domain/result/Result';
import { NotFoundException }  from '../../../shared/domain/exceptions/ApplicationException';
import { ITradeRepository }   from '../../../domains/trade/domain/repository/ITradeRepository';
import { TradeId }            from '../../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState }         from '../../../domains/trade/domain/enums/TradeState.enum';
import {
  AdminTradeDetailDto,
  AdminTradeStateEntry,
} from '../dtos/AdminTradeDetailDto';

// ─── Command ──────────────────────────────────────────────────────────────────

export interface GetAdminTradeDetailCommand {
  readonly tradeId: string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

/**
 * GetAdminTradeDetailUseCase — read-only lookup for the admin panel.
 *
 * Loads a single Trade by ID and builds a flat response DTO including a
 * reconstructed state-transition timeline.
 *
 * ─── Phase 1 limitation ───────────────────────────────────────────────────────
 *
 *   The Trade aggregate stores only two timestamps: `createdAt` (PENDING) and
 *   `updatedAt` (most recent transition). The returned `stateHistory` therefore
 *   contains at most two entries. A full, event-sourced timeline is deferred to
 *   Phase 2 when the event store is added.
 *
 * ─── Access control ───────────────────────────────────────────────────────────
 *
 *   Admin-only. Callers are responsible for enforcing authentication and
 *   authorisation before invoking this use case.
 */
export class GetAdminTradeDetailUseCase {
  constructor(
    private readonly _tradeRepo: ITradeRepository,
  ) {}

  async execute(
    cmd: GetAdminTradeDetailCommand,
  ): Promise<Result<AdminTradeDetailDto>> {
    // ─── Load aggregate ───────────────────────────────────────────────────────
    const trade = await this._tradeRepo.findById(TradeId.from(cmd.tradeId));

    if (!trade) {
      return Result.fail(new NotFoundException('Trade', cmd.tradeId));
    }

    // ─── Reconstruct state history from available timestamps ──────────────────
    //
    // Phase 1: the aggregate does not persist an event log. We synthesise a
    // 1-or-2-entry timeline from `createdAt` (always PENDING) and `updatedAt`
    // (the most recent transition, if any occurred).
    const stateHistory: AdminTradeStateEntry[] = [
      { state: TradeState.PENDING, enteredAt: trade.createdAt },
    ];

    if (trade.state !== TradeState.PENDING) {
      // If the trade is SUSPENDED, surface the pre-suspension state so that
      // operators can see what it will resume to when the risk flag is cleared.
      const note =
        trade.state === TradeState.SUSPENDED && trade.suspendedFromState
          ? `Suspended from ${trade.suspendedFromState}; will resume to that state when the risk flag is cleared`
          : undefined;

      stateHistory.push({
        state:     trade.state,
        enteredAt: trade.updatedAt,
        ...(note !== undefined ? { note } : {}),
      });
    }

    // ─── Build DTO ────────────────────────────────────────────────────────────
    const dto: AdminTradeDetailDto = {
      tradeId:            trade.id.value,
      tradeType:          trade.type,
      buyerId:            trade.buyerId,
      sellerId:           trade.sellerId,
      state:              trade.state,
      isTerminal:         trade.isTerminal,
      suspendedFromState: trade.suspendedFromState ?? null,
      stateHistory,
      createdAt:          trade.createdAt,
      updatedAt:          trade.updatedAt,
    };

    return Result.ok(dto);
  }
}
