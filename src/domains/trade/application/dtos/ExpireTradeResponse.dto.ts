import { TradeState } from '../../domain/enums/TradeState.enum';
import { Trade }      from '../../domain/entities/Trade.entity';

/**
 * Response payload returned by ExpireTradeUseCase on success.
 *
 * ─── Key fields ───────────────────────────────────────────────────────────────
 *
 *   `tradeState`                 — always `CANCELLED_EXPIRED` after expiration.
 *
 *   `expiredFromState`           — the state the trade was in before expiration
 *                                  (PENDING | IN_PAYMENT | PAYMENT_FAILED).
 *                                  Useful for downstream systems that need to
 *                                  decide whether a payment attempt must be
 *                                  voided (IN_PAYMENT case).
 *
 *   `walletReservationReleased`  — `true` when an active reservation was found
 *                                  and released. `false` when no reservation
 *                                  existed (trade had no associated payment
 *                                  reservation yet, e.g. PENDING without a
 *                                  prior payment attempt).
 *
 *   `releasedReservationId`      — ID of the released reservation, or `null`
 *                                  when `walletReservationReleased` is `false`.
 */
export interface ExpireTradeResponseDto {
  /** UUID of the expired trade. */
  readonly tradeId: string;
  /** User ID of the buyer. */
  readonly buyerId: string;
  /** User ID of the seller. */
  readonly sellerId: string;
  /** Always `CANCELLED_EXPIRED`. */
  readonly tradeState: TradeState;
  /** State the trade was in before expiration. */
  readonly expiredFromState: TradeState;
  /** ISO 8601 timestamp when expiration was applied. */
  readonly expiredAt: string;
  /**
   * `true` when an ACTIVE wallet reservation for this trade was found and
   * released, returning the buyer's funds to their available balance.
   * `false` when no active reservation existed.
   */
  readonly walletReservationReleased: boolean;
  /**
   * ID of the reservation that was released.
   * `null` when `walletReservationReleased` is `false`.
   */
  readonly releasedReservationId: string | null;
}

/**
 * Map a Trade (post-expiration) to the response DTO.
 *
 * @param trade                    The trade after calling `trade.expire()`.
 * @param expiredFromState         The state the trade was in before expiration.
 * @param releasedReservationId    ID of the released reservation, or null.
 */
export function toExpireTradeResponseDto(
  trade:                 Trade,
  expiredFromState:      TradeState,
  releasedReservationId: string | null,
): ExpireTradeResponseDto {
  return {
    tradeId:                    trade.id.value,
    buyerId:                    trade.buyerId,
    sellerId:                   trade.sellerId,
    tradeState:                 trade.state,
    expiredFromState,
    expiredAt:                  trade.updatedAt.toISOString(),
    walletReservationReleased:  releasedReservationId !== null,
    releasedReservationId,
  };
}
