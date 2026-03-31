import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';

/**
 * Response DTO returned by the ReserveWalletAmount use case on success.
 *
 * ─── Design notes ──────────────────────────────────────────────────────────────
 *
 *   - The `reservationId` is a use-case-generated UUID. Callers MUST persist it —
 *     it is the handle required to later commit or release the reservation.
 *   - Balance figures are integers (smallest currency unit).
 *   - `expiresAt` is null when the reservation was created without an expiry.
 *   - Timestamps are ISO 8601 strings.
 */
export interface ReserveWalletAmountResponseDto {
  /** Use-case-generated UUID for this reservation. Keep it — needed for commit/release. */
  readonly reservationId: string;

  /** The wallet the funds were reserved from. */
  readonly walletId: string;

  /** Amount reserved, in the smallest currency unit. */
  readonly amount: number;

  /** ISO 4217 currency code. */
  readonly currency: string;

  /** Always ACTIVE immediately after creation. */
  readonly status: ReservationStatus.ACTIVE;

  /** Available balance after the reservation was placed. */
  readonly availableBalanceAfter: number;

  /** Reserved balance after the reservation was placed. */
  readonly reservedBalanceAfter: number;

  /** The external operation this hold is tied to (e.g. a trade UUID). */
  readonly referenceId: string;

  /** Namespace for the referenceId (e.g. "trade", "order"). */
  readonly referenceType: string;

  /** ISO 8601 expiry datetime, or null if the reservation has no expiry. */
  readonly expiresAt: string | null;

  /** ISO 8601 timestamp when the reservation was created. */
  readonly reservedAt: string;
}

/**
 * Map a just-saved WalletAccount + the new reservationId to a response DTO.
 *
 * Must be called after `wallet.reserve()` and `repo.save()` succeed, using the
 * same `reservationId` that was passed to `wallet.reserve()`.
 */
export function toReserveWalletAmountResponseDto(
  wallet: WalletAccount,
  reservationId: string,
): ReserveWalletAmountResponseDto {
  // The reservation is guaranteed to exist and be ACTIVE immediately after reserve().
  const reservation = wallet.allReservations.find((r) => r.id === reservationId)!;

  return {
    reservationId,
    walletId:              wallet.id.value,
    amount:                reservation.amount.amount,
    currency:              reservation.amount.currency,
    status:                ReservationStatus.ACTIVE,
    availableBalanceAfter: wallet.balance.available.amount,
    reservedBalanceAfter:  wallet.balance.reserved.amount,
    referenceId:           reservation.referenceId,
    referenceType:         reservation.referenceType,
    expiresAt:             reservation.expiresAt?.toISOString() ?? null,
    reservedAt:            reservation.reservedAt.toISOString(),
  };
}
