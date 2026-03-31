import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType } from '../../domain/enums/TradeType.enum';
import { Trade } from '../../domain/entities/Trade.entity';

/**
 * Response DTO returned by the CreateTrade use case on success.
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - Contains only scalar, serialisable values — no domain entities or
 *     value objects cross this boundary.
 *   - The `state` will always be `PENDING` for a newly created trade, but is
 *     included explicitly so clients do not need to assume it.
 *   - Timestamps are ISO 8601 strings, not Date objects, so JSON serialisation
 *     is unambiguous regardless of the HTTP framework used.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - Internal version field (optimistic concurrency detail, not a client concern).
 *   - suspendedFromState (internal state machine detail).
 *   - Domain events (dispatched internally, never surfaced in the response).
 */
export interface CreateTradeResponseDto {
  /** The newly assigned trade ID (UUID). */
  readonly tradeId: string;

  /** Always PENDING at creation. Included for client explicitness. */
  readonly state: TradeState;

  /** The type of exchange agreed upon. */
  readonly tradeType: TradeType;

  /** The user ID of the buyer. */
  readonly buyerId: string;

  /** The user ID of the seller. */
  readonly sellerId: string;

  /** ISO 8601 timestamp of trade creation. */
  readonly createdAt: string;
}

/**
 * Map a Trade aggregate to a CreateTradeResponseDto.
 *
 * Lives alongside the DTO so the use case does not need to know the
 * mapping logic. Only this mapper may access the aggregate's public getters
 * for the purpose of building the response.
 *
 * @example
 * const dto = toCreateTradeResponseDto(trade);
 * return Result.ok(dto);
 */
export function toCreateTradeResponseDto(trade: Trade): CreateTradeResponseDto {
  return {
    tradeId:   trade.id.value,
    state:     trade.state,
    tradeType: trade.type,
    buyerId:   trade.buyerId,
    sellerId:  trade.sellerId,
    createdAt: trade.createdAt.toISOString(),
  };
}
