import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';

/**
 * RefundRequest — the input passed to every ITradeRefundHandler.
 *
 * Each handler uses only the fields relevant to its payment method and ignores
 * the rest. This avoids creating a separate input type per handler.
 */
export interface RefundRequest {
  /** Full payment aggregate — handlers read method, status, and transactions. */
  readonly payment:       PaymentRequest;
  readonly correlationId: string;

  // ─── MILEAGE-specific context ──────────────────────────────────────────────
  //
  // The buyer's wallet identifiers are needed to locate and release an
  // ACTIVE reservation. If omitted, MileageRefundHandler returns SKIPPED.
  //
  // Phase 2: derive these automatically from the wallet repo using the
  //   payment's referenceId (tradeId) so the caller doesn't need to supply them.
  readonly walletId?:      string;
  readonly reservationId?: string;

  // ─── EXTERNAL_PG-specific context ─────────────────────────────────────────
  //
  // Phase 2: add externalRefundReason, refundAmount overrides, etc. here.
  // The ExternalPgRefundHandler can extract the gateway transaction ID from
  // payment.transactions without needing additional fields.
}

// ─── Refund result ────────────────────────────────────────────────────────────

/**
 * RefundResult — what a handler returns after attempting a refund.
 *
 * Does NOT include the payment method — the TradeRefundDispatcher adds that
 * when building the final RefundOutcome for the response DTO.
 *
 * ─── Status semantics ─────────────────────────────────────────────────────────
 *
 *   REFUNDED         — funds were returned to the buyer (wallet release or PG refund).
 *                      `amount` and `currency` reflect what was returned.
 *                      `reference` is the reservation ID (MILEAGE) or the PG refund
 *                      transaction ID (EXTERNAL_PG).
 *
 *   PROVIDER_PENDING — the refund was submitted to a provider but confirmation
 *                      is asynchronous. Phase 1: used by ExternalPgRefundHandler
 *                      as a stub. Phase 2: replace with a real async flow.
 *
 *   SKIPPED          — a refund was attempted but not performed. Reasons include:
 *                      reservation not ACTIVE, wallet/reservation not found,
 *                      wallet IDs not provided, payment not yet captured.
 *                      This is always non-blocking — the trade is still cancelled.
 */
export type RefundResult =
  | {
      status:    'REFUNDED';
      amount:    number;
      currency:  string;
      /** Reservation ID for MILEAGE; PG refund ID for EXTERNAL_PG. */
      reference: string;
      /** ISO 8601 string. */
      refundedAt: string;
    }
  | {
      status: 'PROVIDER_PENDING';
      /**
       * Human-readable explanation of why confirmation is pending.
       * Phase 1 stub message: "External PG refund not implemented. Phase 2: …"
       */
      note: string;
    }
  | {
      status: 'SKIPPED';
      /** Why the refund was not performed. */
      reason: string;
    };

// ─── Handler interface ────────────────────────────────────────────────────────

/**
 * ITradeRefundHandler — contract for a single payment-method refund handler.
 *
 * ─── Adding a new payment method ──────────────────────────────────────────────
 *
 *   1. Create a class implementing this interface.
 *   2. Set `supportedMethod` to the target PaymentMethod value.
 *   3. Implement `execute()` with the real refund logic (or a Phase 2 stub).
 *   4. Register the handler via TradeRefundDispatcher.register() in AppContainer.
 *
 * No changes are needed to TradeCancellationOrchestrationService or the DTO layer.
 *
 * ─── Behaviour contract ───────────────────────────────────────────────────────
 *
 *   - Must NEVER throw for expected domain / provider failures. Return a
 *     typed RefundResult instead.
 *   - Infrastructure errors (DB down, network failure) may throw — they bubble
 *     up as HTTP 500. Best-effort retries are the caller's concern.
 *   - Must be idempotent where possible: a second call with the same input
 *     should return SKIPPED rather than double-refunding.
 */
export interface ITradeRefundHandler {
  /** The payment method this handler processes. */
  readonly supportedMethod: PaymentMethod;

  /** Attempt to refund the payment and return the outcome. */
  execute(request: RefundRequest): Promise<RefundResult>;
}
