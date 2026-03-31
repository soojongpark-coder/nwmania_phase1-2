import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';

/**
 * Response DTO returned by the CommitReservedWalletAmount use case on success.
 *
 * ─── Design notes ──────────────────────────────────────────────────────────────
 *
 *   Committing (settling) a reservation permanently removes the reserved funds
 *   from the wallet. The available balance is unchanged; the reserved balance
 *   decreases by the reservation amount.
 *
 *   - `status` is always SETTLED on success.
 *   - `reservedBalanceAfter` reflects the wallet's reserved balance after settlement.
 *   - `availableBalanceAfter` reflects the wallet's available balance (unchanged by settle).
 */
export interface CommitReservedWalletAmountResponseDto {
  /** The reservation that was settled. */
  readonly reservationId: string;

  /** The wallet the funds were settled from. */
  readonly walletId: string;

  /** The amount that was settled, in the smallest currency unit. */
  readonly amount: number;

  /** ISO 4217 currency code. */
  readonly currency: string;

  /** Always SETTLED on success. */
  readonly status: ReservationStatus.SETTLED;

  /** Reserved balance after settlement (decreased by the reservation amount). */
  readonly reservedBalanceAfter: number;

  /** Available balance after settlement (unchanged — funds left the wallet). */
  readonly availableBalanceAfter: number;

  /** The external operation this hold was tied to. */
  readonly referenceId: string;

  /** Namespace for the referenceId. */
  readonly referenceType: string;

  /** ISO 8601 timestamp when the reservation was settled. */
  readonly settledAt: string;
}

/**
 * Map a just-saved WalletAccount + the settled reservationId to a response DTO.
 *
 * Must be called after `wallet.settleReservation()` and `repo.save()` succeed.
 */
export function toCommitReservedWalletAmountResponseDto(
  wallet: WalletAccount,
  reservationId: string,
): CommitReservedWalletAmountResponseDto {
  const reservation = wallet.allReservations.find((r) => r.id === reservationId)!;

  return {
    reservationId,
    walletId:              wallet.id.value,
    amount:                reservation.amount.amount,
    currency:              reservation.amount.currency,
    status:                ReservationStatus.SETTLED,
    reservedBalanceAfter:  wallet.balance.reserved.amount,
    availableBalanceAfter: wallet.balance.available.amount,
    referenceId:           reservation.referenceId,
    referenceType:         reservation.referenceType,
    settledAt:             reservation.settledAt!.toISOString(),
  };
}
