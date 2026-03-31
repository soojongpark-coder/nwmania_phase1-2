/**
 * IWalletPaymentPort — explicit service boundary between the Payment domain
 * and the Wallet domain.
 *
 * ─── Why this port exists ─────────────────────────────────────────────────────
 *
 *   The Payment domain must deduct mileage when processing MILEAGE payments,
 *   but it must NOT directly call wallet repository methods or wallet domain
 *   entities. That would create tight coupling between two bounded contexts and
 *   violate the "Payment domain should not directly mutate wallet internals"
 *   requirement.
 *
 *   This interface is the solution: a narrow, purpose-built contract that
 *   expresses ONLY what the payment gateway needs from the wallet domain.
 *   The concrete implementation lives in infrastructure and delegates to the
 *   existing wallet use cases (CommitReservedWalletAmountUseCase,
 *   ReleaseReservedWalletAmountUseCase).
 *
 * ─── Responsibility split ─────────────────────────────────────────────────────
 *
 *   Payment domain (use case)
 *     → calls ReserveWalletAmountUseCase BEFORE charge attempt (hold funds)
 *     → calls MileagePaymentGateway.charge() which uses this port to settle
 *     → on failure: calls this port's releaseReservation() to unblock funds
 *
 *   Wallet domain (port implementation)
 *     → CommitReservedWalletAmountUseCase backs settleReservation()
 *     → ReleaseReservedWalletAmountUseCase backs releaseReservation()
 *
 * ─── What this port does NOT expose ──────────────────────────────────────────
 *
 *   - No direct access to WalletAccount aggregate.
 *   - No balance queries (use a separate read port if needed).
 *   - No reservation creation (that's the use case's job before charging).
 *
 * @example
 * // Concrete implementation wired at startup:
 * const walletPaymentPort = new WalletPaymentPortAdapter(
 *   commitUseCase,
 *   releaseUseCase,
 * );
 * const mileageGateway = new MileagePaymentGateway(walletPaymentPort);
 */
export interface IWalletPaymentPort {
  /**
   * Settle an active wallet reservation — confirms the mileage deduction.
   *
   * Called by MileagePaymentGateway when the charge should be finalised.
   * Backs onto CommitReservedWalletAmountUseCase in the Wallet domain.
   *
   * @returns `{ status: 'SETTLED' }` on success.
   *          `{ status: 'FAILED', reason: string }` when the reservation
   *          cannot be settled (already settled/released, wallet frozen, etc.).
   */
  settleReservation(request: SettleReservationRequest): Promise<SettleReservationResult>;

  /**
   * Release an active wallet reservation — returns the held funds to the
   * available balance without charging the buyer.
   *
   * Called by the use case when a mileage charge attempt fails and the
   * reservation must be freed so the buyer can use those funds elsewhere.
   * Backs onto ReleaseReservedWalletAmountUseCase in the Wallet domain.
   *
   * @returns `{ status: 'RELEASED' }` on success.
   *          `{ status: 'FAILED', reason: string }` when the reservation
   *          cannot be released (already committed/released, etc.).
   */
  releaseReservation(request: ReleaseReservationRequest): Promise<ReleaseReservationResult>;
}

// ─── Request / result types ───────────────────────────────────────────────────

export interface SettleReservationRequest {
  readonly walletId: string;
  readonly reservationId: string;
  readonly correlationId: string;
}

export type SettleReservationResult =
  | { readonly status: 'SETTLED' }
  | { readonly status: 'FAILED'; readonly reason: string };

export interface ReleaseReservationRequest {
  readonly walletId: string;
  readonly reservationId: string;
  readonly correlationId: string;
}

export type ReleaseReservationResult =
  | { readonly status: 'RELEASED' }
  | { readonly status: 'FAILED'; readonly reason: string };
