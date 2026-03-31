import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { ITradeRefundHandler, RefundRequest, RefundResult } from './ITradeRefundHandler';

/**
 * MileageRefundHandler — refunds a MILEAGE payment by releasing the buyer's
 * active wallet reservation back to their available balance.
 *
 * ─── What this handler does ───────────────────────────────────────────────────
 *
 *   1. Guard: if walletId or reservationId are absent → return SKIPPED.
 *      Phase 2: derive these automatically from the wallet repository using the
 *      payment's tradeId so callers don't need to supply them explicitly.
 *
 *   2. Attempt to release the reservation via ReleaseReservedWalletAmountUseCase.
 *
 *   3. Map the result:
 *      - Release succeeded   → REFUNDED (amount/currency/reference/refundedAt).
 *      - Release failed      → SKIPPED  (reason from the use case error).
 *        Reasons include: reservation not ACTIVE (already SETTLED, RELEASED, or
 *        EXPIRED), wallet not found, reservation not found, wallet CLOSED.
 *        None of these block cancellation — the trade is still cancelled.
 *
 * ─── Idempotency ──────────────────────────────────────────────────────────────
 *
 *   A second call with the same reservationId after a successful release returns
 *   SKIPPED (the reservation is no longer ACTIVE), never double-refunds.
 *
 * ─── Phase 2 improvements ─────────────────────────────────────────────────────
 *
 *   - Auto-derive walletId + reservationId from the wallet repository by looking
 *     up the ACTIVE reservation for this trade (eliminating the caller requirement
 *     to supply them). See the comment in RefundRequest.walletId.
 *   - Handle wallet-service unavailability with a retry policy.
 */
export class MileageRefundHandler implements ITradeRefundHandler {
  readonly supportedMethod = PaymentMethod.MILEAGE;

  constructor(
    private readonly _releaseUseCase: ReleaseReservedWalletAmountUseCase,
  ) {}

  async execute(request: RefundRequest): Promise<RefundResult> {
    // ─── Guard: wallet identifiers required ───────────────────────────────────
    //
    // Without walletId + reservationId we cannot locate the reservation to
    // release. Return SKIPPED so cancellation is never blocked.
    //
    // Phase 2: remove this guard and derive the IDs automatically by querying
    //   the wallet repository for the ACTIVE reservation tied to
    //   request.payment.tradeId. This eliminates the caller's responsibility
    //   to supply the IDs and handles the case where they are unavailable.

    if (!request.walletId || !request.reservationId) {
      return {
        status: 'SKIPPED',
        reason:
          'walletId and reservationId were not provided — cannot locate the wallet reservation. ' +
          'Phase 2: derive these automatically from the wallet repository using the payment tradeId.',
      };
    }

    // ─── Attempt release ──────────────────────────────────────────────────────

    const releaseResult = await this._releaseUseCase.execute({
      walletId:      request.walletId,
      reservationId: request.reservationId,
      correlationId: request.correlationId,
    });

    if (releaseResult.isSuccess) {
      const details = releaseResult.value;
      return {
        status:     'REFUNDED',
        amount:     details.amount,
        currency:   details.currency,
        // The reservation ID serves as the stable refund reference for MILEAGE.
        // It identifies exactly which hold was lifted, and is useful for
        // reconciliation and downstream event consumers.
        reference:  request.reservationId,
        refundedAt: details.releasedAt,
      };
    }

    // ─── Release failed — non-blocking ────────────────────────────────────────
    //
    // Common reasons (all safe, idempotent):
    //   - Reservation not ACTIVE (already SETTLED, RELEASED, or EXPIRED).
    //     ProcessPaymentUseCase may have already released it in its own
    //     compensation path. A prior cancellation attempt also produces this.
    //   - Wallet or reservation not found (IDs supplied by caller were wrong).
    //   - Wallet is CLOSED.
    //
    // None of these should block cancellation.

    return {
      status: 'SKIPPED',
      reason: releaseResult.error.message,
    };
  }
}
