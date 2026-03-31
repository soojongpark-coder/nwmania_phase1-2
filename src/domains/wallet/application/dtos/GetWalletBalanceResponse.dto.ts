import { WalletAccount } from '../../domain/entities/WalletAccount.entity';
import { WalletStatus } from '../../domain/enums/WalletStatus.enum';

/**
 * Response DTO returned by the GetWalletBalance use case on success.
 *
 * ─── Design notes ──────────────────────────────────────────────────────────────
 *
 *   - Returns only scalar, serialisable values — no domain objects cross this
 *     boundary.
 *   - Both `available` and `reserved` amounts are returned as integers (smallest
 *     currency unit) to avoid floating-point ambiguity on the client side.
 *   - `total` is a convenience field (`available + reserved`) so clients do not
 *     need to compute it themselves.
 *   - `status` is included so callers can render frozen/closed wallet UI states
 *     without a separate request.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `version` — optimistic concurrency detail, not a client concern.
 *   - `reservations` — returned as a separate endpoint when needed.
 *   - Domain events — dispatched internally, never surfaced in responses.
 */
export interface GetWalletBalanceResponseDto {
  /** The wallet's unique identifier (UUID). */
  readonly walletId: string;

  /** The user who owns this wallet. */
  readonly userId: string;

  /** ISO 4217 currency code (e.g. "KRW", "USD"). */
  readonly currency: string;

  /** Current operational status of the wallet. */
  readonly status: WalletStatus;

  /**
   * Available balance — funds that can be spent or reserved immediately.
   * Integer in the smallest currency unit (e.g. Korean Won cents do not exist,
   * so this is the raw KRW amount).
   */
  readonly availableBalance: number;

  /**
   * Reserved balance — funds held for in-flight transactions.
   * These are unavailable until the reservation is settled or released.
   */
  readonly reservedBalance: number;

  /**
   * Total balance = available + reserved.
   * Convenience field; equals the total funds attributable to the wallet.
   */
  readonly totalBalance: number;

  /** ISO 8601 timestamp of wallet creation. */
  readonly createdAt: string;

  /** ISO 8601 timestamp of the most recent balance or status change. */
  readonly updatedAt: string;
}

/**
 * Map a WalletAccount aggregate to a GetWalletBalanceResponseDto.
 *
 * @example
 * const dto = toGetWalletBalanceResponseDto(wallet);
 * return Result.ok(dto);
 */
export function toGetWalletBalanceResponseDto(
  wallet: WalletAccount,
): GetWalletBalanceResponseDto {
  return {
    walletId:         wallet.id.value,
    userId:           wallet.userId,
    currency:         wallet.currency,
    status:           wallet.status,
    availableBalance: wallet.balance.available.amount,
    reservedBalance:  wallet.balance.reserved.amount,
    totalBalance:     wallet.balance.total.amount,
    createdAt:        wallet.createdAt.toISOString(),
    updatedAt:        wallet.updatedAt.toISOString(),
  };
}
