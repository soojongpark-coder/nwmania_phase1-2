import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ITradeRefundHandler, RefundRequest, RefundResult } from './ITradeRefundHandler';

/**
 * ExternalPgRefundHandler — Phase 1 stub for EXTERNAL_PG refunds.
 *
 * Always returns PROVIDER_PENDING. Operator action is required to issue the
 * refund manually via the PG dashboard until Phase 2 is implemented.
 *
 * ─── Phase 2: replacing this stub ────────────────────────────────────────────
 *
 *   To implement the real refund:
 *
 *   1. Extract the PG transaction ID from the payment aggregate:
 *        const tx = request.payment.transactions
 *          .find(t => t.status === PaymentTransactionStatus.SUCCEEDED);
 *        const pgTxId = tx?.pgReference;
 *
 *   2. Resolve the correct PG client from a provider registry (Toss, KakaoPay,
 *      etc.), similar to how PaymentGatewayResolver works for charges.
 *
 *   3. Call the PG refund API with the pgTxId and the refund amount.
 *
 *   4. Map the PG response:
 *        - Synchronous confirmation  → return { status: 'REFUNDED', ... }
 *        - Asynchronous (webhook)    → return { status: 'PROVIDER_PENDING', ... }
 *                                      (Phase 2: handle webhook in a dedicated handler)
 *        - PG rejects refund         → return { status: 'SKIPPED', reason: pgError }
 *                                      (e.g. refund window expired, already refunded)
 *
 *   5. Record the PG refund reference ID as the `reference` field in RefundResult.
 *      This enables reconciliation: tie the refund back to the original charge
 *      via the PG's transaction ID.
 *
 *   6. Never throw for expected PG failures — return a typed RefundResult instead.
 *      Infrastructure errors (network down, timeout) may throw and will bubble
 *      up as HTTP 500. Best-effort retries are the caller's concern.
 *
 * ─── Invariant ────────────────────────────────────────────────────────────────
 *
 *   This handler must NEVER block trade cancellation. The trade is cancelled
 *   regardless of the refund outcome. PROVIDER_PENDING simply signals that the
 *   refund confirmation is not yet available.
 */
export class ExternalPgRefundHandler implements ITradeRefundHandler {
  readonly supportedMethod = PaymentMethod.EXTERNAL_PG;

  // Phase 2: inject the PG refund port here, e.g.:
  //   constructor(private readonly _pgRefundPort: IExternalPgRefundPort) {}

  async execute(_request: RefundRequest): Promise<RefundResult> {
    // ─── Phase 1 stub ─────────────────────────────────────────────────────────
    //
    // Real PG refund API integration is planned for Phase 2.
    //
    // Until then, the cancellation is recorded and the refund outcome is marked
    // PROVIDER_PENDING. The operator should initiate the refund manually via
    // the PG dashboard using the payment's transaction reference.
    //
    // The `note` field is surfaced in the cancel response DTO so the caller
    // (API consumer, admin dashboard) knows what action to take.
    //
    // Phase 2: replace this entire method body with real PG client logic.
    // ─────────────────────────────────────────────────────────────────────────

    return {
      status: 'PROVIDER_PENDING',
      note:
        'External PG refund is not implemented in Phase 1. ' +
        'Phase 2: wire the real PG refund API call here (Toss / KakaoPay). ' +
        'Operator action required: initiate the refund manually via the PG dashboard ' +
        'using the payment transaction reference.',
    };
  }
}
