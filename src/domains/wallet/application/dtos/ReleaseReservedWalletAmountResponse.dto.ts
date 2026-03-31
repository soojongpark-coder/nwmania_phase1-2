import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';

/**
 * Response DTO returned by the ReleaseReservedWalletAmount use case on success.
 *
 * ─── Design notes ──────────────────────────────────────────────────────────────
 *
 *   Releasing a reservation returns the held funds to the wallet's available
 *   balance. The reserved balance decreases; the available balance increases
 *   by the same amount.
 *
 *   - `status` is always RELEASED on success.
 *   - `availableBalanceAfter` reflects the wallet's available balance after release
 *     (increased by the reservation amount).
 *   - `reservedBalanceAfter` reflects the wallet's reserved balance after release
 *     (decreased by the reservation amount).
 */
export interface ReleaseReservedWalletAmountResponseDto {
  /** The reservation that was released. */
  readonly reservationId: string;

  /** The wallet the funds were released back to. */
  readonly walletId: string;

  /** The amount that was released, in the smallest currency unit. */
  readonly amount: number;

  /** ISO 4217 currency code. */
  readonly currency: string;

  /** Always RELEASED on success. */
  readonly status: ReservationStatus.RELEASED;

  /** Available balance after release (increased by the reservation amount). */
  readonly availableBalanceAfter: number;

  /** Reserved balance after release (decreased by the reservation amount). */
  readonly reservedBalanceAfter: number;

  /** The external operation this hold was tied to. */
  readonly referenceId: string;

  /** Namespace for the referenceId. */
  readonly referenceType: string;

  /** ISO 8601 timestamp when the reservation was released. */
  readonly releasedAt: string;
}

/**
 * Map a just-saved WalletAccount + the released reservationId to a response DTO.
 *
 * Must be called after `wallet.releaseReservation()` and `repo.save()` succeed.
 */
export function toReleaseReservedWalletAmountResponseDto(
  wallet: WalletAccount,
  reservationId: string,
): ReleaseReservedWalletAmountResponseDto {
  const reservation = wallet.allReservations.find((r) => r.id === reservationId)!;

  return {
    reservationId,
    walletId:              wallet.id.value,
    amount:                reservation.amount.amount,
    currency:              reservation.amount.currency,
    status:                ReservationStatus.RELEASED,
    availableBalanceAfter: wallet.balance.available.amount,
    reservedBalanceAfter:  wallet.balance.reserved.amount,
    referenceId:           reservation.referenceId,
    referenceType:         reservation.referenceType,
    releasedAt:            reservation.releasedAt!.toISOString(),
  };
}
