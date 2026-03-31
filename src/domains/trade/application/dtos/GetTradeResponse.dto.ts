import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType } from '../../domain/enums/TradeType.enum';
import { Trade } from '../../domain/entities/Trade.entity';

/**
 * Response DTO returned by the GetTrade use case on success.
 *
 * ─── Design notes ──────────────────────────────────────────────────────────────
 *
 *   - Contains only scalar, serialisable values — no domain objects cross this
 *     boundary.
 *   - `updatedAt` is included because callers need to know when the last state
 *     change occurred (e.g. to display "last updated" in the UI).
 *   - `isTerminal` is a convenience flag so clients do not need to maintain
 *     their own copy of the terminal-state set.
 *   - Timestamps are ISO 8601 strings, not Date objects.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `version` — optimistic concurrency detail, not a client concern.
 *   - `suspendedFromState` — internal state-machine bookkeeping.
 *   - Domain events — dispatched internally, never surfaced in responses.
 */
export interface GetTradeResponseDto {
  /** The trade's unique identifier (UUID). */
  readonly tradeId: string;

  /** Current state of the trade. */
  readonly state: TradeState;

  /** Whether the trade is in a terminal state (COMPLETED or CANCELLED). */
  readonly isTerminal: boolean;

  /** The type of exchange agreed upon. */
  readonly tradeType: TradeType;

  /** The user ID of the buyer. */
  readonly buyerId: string;

  /** The user ID of the seller. */
  readonly sellerId: string;

  /** ISO 8601 timestamp of trade creation. */
  readonly createdAt: string;

  /** ISO 8601 timestamp of the most recent state change. */
  readonly updatedAt: string;
}

/**
 * Map a Trade aggregate to a GetTradeResponseDto.
 *
 * @example
 * const dto = toGetTradeResponseDto(trade);
 * return Result.ok(dto);
 */
export function toGetTradeResponseDto(trade: Trade): GetTradeResponseDto {
  return {
    tradeId:    trade.id.value,
    state:      trade.state,
    isTerminal: trade.isTerminal,
    tradeType:  trade.type,
    buyerId:    trade.buyerId,
    sellerId:   trade.sellerId,
    createdAt:  trade.createdAt.toISOString(),
    updatedAt:  trade.updatedAt.toISOString(),
  };
}
