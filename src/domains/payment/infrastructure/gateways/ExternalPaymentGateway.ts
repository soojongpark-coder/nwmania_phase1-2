import { v4 as uuidv4 } from 'uuid';
import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';
import {
  IPaymentGateway,
  ChargeRequest,
  ChargeResult,
  VoidRequest,
  VoidResult,
  ExternalPgChargeMetadata,
} from '../../application/gateway/IPaymentGateway';
import { GatewayChannelMismatchException } from './MileagePaymentGateway';

/**
 * ExternalPaymentGateway — Phase 1 placeholder for external PG integration.
 *
 * ─── Phase 1 behaviour ────────────────────────────────────────────────────────
 *
 *   This is a stub that:
 *   - Accepts any EXTERNAL_PG charge request.
 *   - Returns SUCCEEDED immediately with a fake pgReference.
 *   - Makes NO real network calls — no SDK is invoked.
 *   - Simulates the SYNC success path (as if the PG confirmed instantly).
 *
 *   This allows the full payment lifecycle to be exercised in Phase 1
 *   (PaymentRequest → PROCESSING → SUCCEEDED) without a real PG integration.
 *
 * ─── Phase 2 replacement ──────────────────────────────────────────────────────
 *
 *   Replace this class (or register a provider-keyed gateway alongside it)
 *   with a real implementation, e.g.:
 *
 *     class TossPaymentGateway implements IPaymentGateway {
 *       readonly channel    = PaymentMethod.EXTERNAL_PG;
 *       readonly providerKey = 'toss';
 *
 *       async charge(request: ChargeRequest): Promise<ChargeResult> {
 *         const response = await this._tossClient.confirm({
 *           paymentKey: metadata.pgOrderId,
 *           orderId:    request.transactionId,
 *           amount:     request.amount,
 *         });
 *         if (response.status === 'DONE') {
 *           return { status: 'SUCCEEDED', pgReference: response.paymentKey };
 *         }
 *         if (response.status === 'WAITING_FOR_DEPOSIT') {
 *           return { status: 'PENDING', pgReference: response.paymentKey };
 *         }
 *         return { status: 'FAILED', reason: response.failure.message };
 *       }
 *
 *       async void(request: VoidRequest): Promise<VoidResult> {
 *         await this._tossClient.cancel(request.pgReference!, { cancelReason: 'user_cancel' });
 *         return { status: 'VOIDED' };
 *       }
 *     }
 *
 *   Register alongside the stub for gradual rollout:
 *     resolver.register(new ExternalPaymentGateway());         // fallback
 *     resolver.register(new TossPaymentGateway(client), 'toss'); // production
 *
 * ─── Async PG flow (Phase 2) ──────────────────────────────────────────────────
 *
 *   Real external PGs operate asynchronously:
 *     1. charge() returns PENDING + pgReference.
 *     2. Use case calls payment.markTransactionSubmitted(txId, pgRef, corr).
 *     3. PG sends a webhook → webhook handler loads the PaymentRequest and
 *        calls recordSuccess() or recordFailure().
 *
 *   The stub bypasses this flow by returning SUCCEEDED immediately.
 *
 * ─── No providerKey on the default stub ─────────────────────────────────────
 *
 *   `providerKey` is `undefined`, meaning this stub is the default handler
 *   for all EXTERNAL_PG charges. When a real provider is added with a key
 *   (e.g. 'toss'), requests without a providerKey continue to hit this stub,
 *   while requests with `providerKey: 'toss'` go to TossPaymentGateway.
 *
 * @example
 * const resolver = new PaymentGatewayResolver();
 * resolver.register(new ExternalPaymentGateway()); // default EXTERNAL_PG stub
 */
export class ExternalPaymentGateway implements IPaymentGateway {
  readonly channel     = PaymentMethod.EXTERNAL_PG;
  readonly providerKey = undefined; // default EXTERNAL_PG handler — no specific provider.

  // ─── charge() ─────────────────────────────────────────────────────────────

  /**
   * Phase 1 stub: immediately returns SUCCEEDED with a synthetic pgReference.
   *
   * In Phase 2, replace this with a real PG API call that may return PENDING
   * for asynchronous confirmation flows.
   *
   * @returns `{ status: 'SUCCEEDED', pgReference: 'stub-pg-ref-<uuid>' }`
   */
  async charge(request: ChargeRequest): Promise<ChargeResult> {
    this._assertChannel(request.channel);

    // Phase 1: accept the metadata for forward-compatibility but do not use it.
    // In Phase 2, extract pgOrderId, buyerName, etc. and pass to the real SDK.
    void (request.metadata as ExternalPgChargeMetadata | undefined);

    // Simulate a synchronous SUCCEEDED response with a synthetic reference.
    const pgReference = `stub-pg-ref-${uuidv4()}`;
    return { status: 'SUCCEEDED', pgReference };
  }

  // ─── void() ───────────────────────────────────────────────────────────────

  /**
   * Phase 1 stub: void is not yet implemented for EXTERNAL_PG.
   *
   * In Phase 2, call the PG provider's cancel/void API and return VOIDED
   * or FAILED based on the response.
   *
   * @throws GatewayNotImplementedException — callers should catch this and
   *         handle the unvoided SUBMITTED transaction manually.
   */
  async void(_request: VoidRequest): Promise<VoidResult> {
    throw new GatewayNotImplementedException(
      PaymentMethod.EXTERNAL_PG,
      'void',
      'External PG void/reversal is not implemented in Phase 1. ' +
        'Handle cancelled SUBMITTED transactions manually or via Phase 2 webhook integration.',
    );
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private _assertChannel(channel: PaymentMethod): void {
    if (channel !== PaymentMethod.EXTERNAL_PG) {
      throw new GatewayChannelMismatchException(PaymentMethod.EXTERNAL_PG, channel);
    }
  }
}

// ─── Exception ────────────────────────────────────────────────────────────────

/**
 * Thrown by gateway methods that are not yet implemented in the current phase.
 *
 * Callers should catch this and either:
 *   - Skip the operation (e.g. skip void — handle manually).
 *   - Surface it as a 501 Not Implemented to the API caller.
 *   - Fall back to a manual process.
 */
export class GatewayNotImplementedException extends Error {
  constructor(channel: PaymentMethod, operation: string, hint: string) {
    super(`${channel} gateway "${operation}" is not implemented: ${hint}`);
    this.name = 'GatewayNotImplementedException';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
