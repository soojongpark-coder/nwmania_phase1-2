import {
  IWalletPaymentPort,
  SettleReservationRequest,
  SettleReservationResult,
  ReleaseReservationRequest,
  ReleaseReservationResult,
} from '../../application/ports/IWalletPaymentPort';
import { CommitReservedWalletAmountUseCase } from '../../../wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { ReleaseReservedWalletAmountUseCase } from '../../../wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';

/**
 * WalletPaymentPortAdapter — adapts Wallet domain use cases to the Payment domain's
 * IWalletPaymentPort service boundary.
 *
 * ─── Why this adapter exists ──────────────────────────────────────────────────
 *
 *   The Payment domain (MileagePaymentGateway) must deduct mileage without
 *   directly importing or depending on Wallet domain internals. IWalletPaymentPort
 *   is the narrow contract that expresses what Payment needs from Wallet.
 *
 *   This adapter lives in Payment infrastructure and delegates each operation to
 *   the Wallet application layer's own use cases — which is the correct entry
 *   point into the Wallet domain.
 *
 * ─── Call chain ───────────────────────────────────────────────────────────────
 *
 *   MileagePaymentGateway.charge()
 *     → IWalletPaymentPort.settleReservation()
 *       → WalletPaymentPortAdapter.settleReservation()
 *         → CommitReservedWalletAmountUseCase.execute()
 *           → WalletAccount.settleReservation()
 *
 *   MileagePaymentGateway.void()
 *     → IWalletPaymentPort.releaseReservation()
 *       → WalletPaymentPortAdapter.releaseReservation()
 *         → ReleaseReservedWalletAmountUseCase.execute()
 *           → WalletAccount.releaseReservation()
 *
 * ─── Failure mapping ──────────────────────────────────────────────────────────
 *
 *   On use-case failure, the adapter converts the Result.fail() into the
 *   IWalletPaymentPort's discriminated union (FAILED + reason). The gateway
 *   then converts that into ChargeResult / VoidResult.
 *
 *   Infrastructure exceptions (database failures) are NOT caught — they bubble
 *   up to the global error handler as 500 responses.
 *
 * @example
 * // Wired at startup:
 * const walletPortAdapter = new WalletPaymentPortAdapter(commitUseCase, releaseUseCase);
 * const mileageGateway    = new MileagePaymentGateway(walletPortAdapter);
 * resolver.register(mileageGateway);
 */
export class WalletPaymentPortAdapter implements IWalletPaymentPort {
  constructor(
    private readonly _commitUseCase: CommitReservedWalletAmountUseCase,
    private readonly _releaseUseCase: ReleaseReservedWalletAmountUseCase,
  ) {}

  // ─── settleReservation ─────────────────────────────────────────────────────

  /**
   * Settle (commit) an active wallet reservation.
   *
   * Delegates to CommitReservedWalletAmountUseCase. On use-case failure the
   * Result.error.message is surfaced as the FAILED reason so the gateway can
   * include it in the ChargeResult for logging / support.
   */
  async settleReservation(
    request: SettleReservationRequest,
  ): Promise<SettleReservationResult> {
    const result = await this._commitUseCase.execute({
      walletId:      request.walletId,
      reservationId: request.reservationId,
      correlationId: request.correlationId,
    });

    if (result.isSuccess) {
      return { status: 'SETTLED' };
    }

    return { status: 'FAILED', reason: result.error.message };
  }

  // ─── releaseReservation ────────────────────────────────────────────────────

  /**
   * Release (cancel) an active wallet reservation.
   *
   * Delegates to ReleaseReservedWalletAmountUseCase. Failure is surfaced as a
   * FAILED reason. The gateway interprets this as a VoidResult failure.
   */
  async releaseReservation(
    request: ReleaseReservationRequest,
  ): Promise<ReleaseReservationResult> {
    const result = await this._releaseUseCase.execute({
      walletId:      request.walletId,
      reservationId: request.reservationId,
      correlationId: request.correlationId,
    });

    if (result.isSuccess) {
      return { status: 'RELEASED' };
    }

    return { status: 'FAILED', reason: result.error.message };
  }
}
