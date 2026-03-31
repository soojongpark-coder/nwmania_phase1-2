import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';

// ─── Request types ────────────────────────────────────────────────────────────

/**
 * Common fields for every gateway charge attempt.
 *
 * Channel-specific data lives in `metadata`. Use the typed helpers
 * `MileageChargeMetadata` and `ExternalPgChargeMetadata` when constructing
 * the request so the compiler catches missing fields at the call site.
 */
export interface ChargeRequest {
  /** The PaymentTransaction ID for this attempt. */
  readonly transactionId: string;
  /** The parent PaymentRequest ID. Used for logging and correlation. */
  readonly paymentRequestId: string;
  /** The buyer's userId. */
  readonly payerId: string;
  /** Amount to charge, in the smallest currency unit (e.g. KRW jeon). */
  readonly amount: number;
  readonly currency: string;
  /** Which channel this request targets. Must match the gateway's own channel. */
  readonly channel: PaymentMethod;
  /** Request tracing ID — propagate through all downstream calls. */
  readonly correlationId: string;
  /**
   * Optional PG provider key.
   *
   * When the EXTERNAL_PG channel supports multiple providers (Toss, KakaoPay, …),
   * this identifies which one to use. Omit for single-provider configurations.
   * Used by PaymentGatewayResolver for provider-level dispatch in Phase 2.
   *
   * @example 'toss' | 'kakaopay'
   */
  readonly providerKey?: string;
  /**
   * Channel-specific additional data.
   *
   * MILEAGE:      { walletId: string; reservationId: string }
   * EXTERNAL_PG:  { pgOrderId?: string; buyerName?: string; … }
   *
   * Use the exported `MileageChargeMetadata` / `ExternalPgChargeMetadata`
   * types for a typed construction experience:
   *
   * @example
   * const request: ChargeRequest = {
   *   channel: PaymentMethod.MILEAGE,
   *   metadata: { walletId, reservationId } satisfies MileageChargeMetadata,
   *   ...rest,
   * };
   */
  readonly metadata?: Record<string, unknown>;
}

/**
 * Required metadata for a MILEAGE charge request.
 *
 * The MileagePaymentGateway extracts these from `ChargeRequest.metadata`
 * and passes them to the wallet payment port.
 */
export interface MileageChargeMetadata {
  /** The wallet the reservation was placed on. */
  walletId: string;
  /**
   * The active reservation ID to settle.
   * Created by the use case via ReserveWalletAmountUseCase before calling charge().
   */
  reservationId: string;
}

/**
 * Optional metadata for an EXTERNAL_PG charge request.
 * Extend this as PG providers are integrated.
 */
export interface ExternalPgChargeMetadata {
  /** Provider-assigned order ID, if pre-created on the PG side. */
  pgOrderId?: string;
  /** Buyer display name for PG receipt / dashboard. */
  buyerName?: string;
  /** Buyer email for PG receipt. */
  buyerEmail?: string;
}

// ─── Void request ─────────────────────────────────────────────────────────────

/**
 * Request to void / reverse a previously submitted charge.
 *
 * Used when a payment is cancelled after the transaction reached SUBMITTED
 * status (i.e. the charge was sent to the PG but no webhook has arrived).
 * Phase 2 concern — the interface is defined now for completeness.
 */
export interface VoidRequest {
  readonly transactionId: string;
  readonly paymentRequestId: string;
  /**
   * The external gateway's reference ID returned during charge submission.
   * Required for EXTERNAL_PG; may be null for MILEAGE (use reservationId
   * in metadata instead).
   */
  readonly pgReference: string | null;
  readonly correlationId: string;
  readonly metadata?: Record<string, unknown>;
}

// ─── Result types ─────────────────────────────────────────────────────────────

/**
 * Result of a gateway charge attempt.
 *
 *   SUCCEEDED — charge confirmed synchronously. Call `recordSuccess()` on
 *               the PaymentRequest.
 *
 *   PENDING   — charge submitted to an async gateway; awaiting webhook.
 *               Call `markTransactionSubmitted()` on the PaymentRequest, then
 *               wait for the PG webhook before calling `recordSuccess()` or
 *               `recordFailure()`.
 *               MILEAGE never returns PENDING (synchronous deduction).
 *
 *   FAILED    — charge was rejected or encountered an error. Call
 *               `recordFailure()` on the PaymentRequest.
 */
export type ChargeResult =
  | { readonly status: 'SUCCEEDED'; readonly pgReference: string | null }
  | { readonly status: 'PENDING';   readonly pgReference: string | null }
  | { readonly status: 'FAILED';    readonly reason: string };

/**
 * Result of a gateway void attempt. (Phase 2)
 *
 *   VOIDED  — the charge was successfully reversed.
 *   FAILED  — the void was rejected. Manual intervention may be required.
 */
export type VoidResult =
  | { readonly status: 'VOIDED' }
  | { readonly status: 'FAILED'; readonly reason: string };

// ─── Gateway interface ────────────────────────────────────────────────────────

/**
 * IPaymentGateway — secondary port for executing charge and void operations.
 *
 * ─── Role in the architecture ─────────────────────────────────────────────────
 *
 *   This interface lives in the application layer as a driven port (hexagonal
 *   architecture). The Payment domain's use cases depend on this interface, not
 *   on any concrete SDK or infrastructure detail.
 *
 *   Implementations live in `infrastructure/gateways/` and are injected at
 *   startup via `PaymentGatewayResolver`.
 *
 * ─── What a gateway does ──────────────────────────────────────────────────────
 *
 *   A gateway handles the physical act of charging a buyer:
 *   - MILEAGE:     calls IWalletPaymentPort.settleReservation() to deduct funds.
 *   - EXTERNAL_PG: calls the provider's charge API and returns PENDING or SUCCEEDED.
 *
 *   A gateway does NOT:
 *   - Mutate the PaymentRequest aggregate (that is the use case's job).
 *   - Raise domain events (the use case dispatches events after repo.save()).
 *   - Send notifications (the Notification domain subscribes to events).
 *   - Know about wallet internals (uses IWalletPaymentPort service boundary).
 *
 * ─── Extensibility ────────────────────────────────────────────────────────────
 *
 *   To add a new EXTERNAL_PG provider (e.g. Toss Payments):
 *     1. Create `TossPaymentGateway implements IPaymentGateway`.
 *     2. Set `channel = PaymentMethod.EXTERNAL_PG` and `providerKey = 'toss'`.
 *     3. Register with `resolver.register(new TossPaymentGateway(...), 'toss')`.
 *     4. Pass `providerKey: 'toss'` in ChargeRequest.
 *
 * @example
 * // In a use case:
 * const gateway = gatewayResolver.resolve(channel, request.providerKey);
 * const result  = await gateway.charge({ transactionId, amount, currency, ... });
 *
 * if (result.status === 'SUCCEEDED') payment.recordSuccess(txId, correlationId);
 * if (result.status === 'PENDING')   payment.markTransactionSubmitted(txId, result.pgReference, correlationId);
 * if (result.status === 'FAILED')    payment.recordFailure(txId, result.reason, correlationId);
 */
export interface IPaymentGateway {
  /**
   * The payment channel this gateway serves.
   * Used by PaymentGatewayResolver for registration and dispatch.
   */
  readonly channel: PaymentMethod;

  /**
   * Optional provider key for multi-provider channels (e.g. EXTERNAL_PG).
   * Undefined for single-provider gateways (e.g. MILEAGE).
   */
  readonly providerKey?: string;

  /**
   * Initiate a charge for a PaymentTransaction.
   *
   * The gateway is responsible only for executing the charge. All PaymentRequest
   * state mutations (recordSuccess, recordFailure, markTransactionSubmitted)
   * are performed by the calling use case based on the returned ChargeResult.
   *
   * @param request  Charge parameters including channel-specific metadata.
   * @returns        ChargeResult discriminated union (SUCCEEDED | PENDING | FAILED).
   *
   * @throws GatewayException on unrecoverable infrastructure errors (network down,
   *         invalid credentials, etc.). Use-case catch blocks should call
   *         `idempotencyService.fail()` before re-throwing.
   */
  charge(request: ChargeRequest): Promise<ChargeResult>;

  /**
   * Void / reverse a previously submitted charge. (Phase 2)
   *
   * Called when a payment is cancelled after its transaction reached SUBMITTED
   * status. The gateway must attempt to stop or reverse the charge before it
   * settles. Phase 1 implementations should throw `GatewayNotImplementedException`.
   *
   * @param request  Void parameters including the pgReference.
   * @returns        VoidResult discriminated union (VOIDED | FAILED).
   */
  void(request: VoidRequest): Promise<VoidResult>;
}
