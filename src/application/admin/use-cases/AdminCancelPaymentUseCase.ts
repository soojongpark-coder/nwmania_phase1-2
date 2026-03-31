import { Result }           from '../../../shared/domain/result/Result';
import { NotFoundException } from '../../../shared/domain/exceptions/ApplicationException';
import { IPaymentRequestRepository } from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { PaymentId }     from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import { PaymentStatus } from '../../../domains/payment/domain/enums/PaymentStatus.enum';

/**
 * AdminCancelPaymentUseCase — operator-initiated payment cancellation.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Allows an operator to cancel a payment request — for example when a user
 *   dispute is resolved in the buyer's favour, a fraud signal is confirmed, or
 *   a trade-level cancellation requires the associated payment to be voided.
 *
 * ─── Domain rules respected ───────────────────────────────────────────────────
 *
 *   Cancellation is delegated entirely to `PaymentRequest.cancel()`. The
 *   aggregate enforces its own transition table:
 *   - Allowed from: PENDING, PROCESSING, FAILED.
 *   - Disallowed from: SUCCEEDED (terminal), CANCELLED (terminal).
 *   Any attempt to cancel from a disallowed status raises
 *   `InvalidPaymentTransitionException` (HTTP 422), propagated as `Result.fail`.
 *
 *   When the active transaction is SUBMITTED (PG awaiting webhook), the domain
 *   records the `PaymentCancelled` event so the app layer can issue a gateway
 *   void. The transaction itself remains SUBMITTED until Phase 2 gateway void
 *   handling resolves it.
 *
 * ─── Side effects ─────────────────────────────────────────────────────────────
 *
 *   After a successful cancel:
 *   - The PaymentRequest is persisted in CANCELLED state.
 *   - If the active transaction was not yet SUBMITTED, it is voided in-memory
 *     (its status becomes CANCELLED on the embedded transaction row).
 *   - A `PaymentCancelled` domain event is collected on the aggregate for
 *     downstream dispatch.
 *
 * ─── Error surface ─────────────────────────────────────────────────────────────
 *
 *   `NotFoundException`                 (404) — payment does not exist.
 *   `InvalidPaymentTransitionException` (422) — payment is already terminal.
 *   `ConcurrencyConflictException`      (409) — optimistic lock conflict on save.
 */

// ─── Command ──────────────────────────────────────────────────────────────────

export interface AdminCancelPaymentCommand {
  /** UUID of the PaymentRequest to cancel. */
  readonly paymentId:     string;
  /** Human-readable reason for the cancellation (stored in the domain event). */
  readonly reason:        string;
  /** ID of the admin user who triggered the cancellation (for audit logging). */
  readonly adminId:       string;
  /** Correlation ID from the originating HTTP request. */
  readonly correlationId: string;
}

// ─── Result DTO ───────────────────────────────────────────────────────────────

export interface AdminCancelPaymentResultDto {
  /** UUID of the cancelled PaymentRequest. */
  readonly paymentId:           string;
  /** UUID of the trade this payment was settling. */
  readonly tradeId:             string;
  /** The payment status immediately before cancellation. */
  readonly cancelledFromStatus: PaymentStatus;
  /** The reason supplied by the operator. */
  readonly reason:              string;
  /** ISO 8601 — when the cancellation was recorded (payment.updatedAt). */
  readonly cancelledAt:         string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class AdminCancelPaymentUseCase {
  constructor(
    private readonly _paymentRepo: IPaymentRequestRepository,
  ) {}

  async execute(
    cmd: AdminCancelPaymentCommand,
  ): Promise<Result<AdminCancelPaymentResultDto>> {
    // 1. Load aggregate — 404 if not found.
    const payment = await this._paymentRepo.findById(PaymentId.from(cmd.paymentId));
    if (!payment) {
      return Result.fail(new NotFoundException('PaymentRequest', cmd.paymentId));
    }

    // 2. Capture current status before the domain transition (it becomes
    //    CANCELLED after the call, so we record it here for the response DTO).
    const cancelledFromStatus = payment.status;

    // 3. Delegate to the domain. The aggregate enforces its transition rules,
    //    voids any non-SUBMITTED active transaction, and raises PaymentCancelled.
    //    If the status is already terminal, InvalidPaymentTransitionException
    //    is thrown (422).
    try {
      payment.cancel(cmd.reason, cmd.correlationId);
    } catch (err) {
      return Result.fail(err as Error);
    }

    // 4. Persist. Optimistic locking enforced by the repository.
    await this._paymentRepo.save(payment);

    // 5. Build response DTO.
    return Result.ok({
      paymentId:           payment.id.value,
      tradeId:             payment.tradeId,
      cancelledFromStatus,
      reason:              cmd.reason,
      cancelledAt:         payment.updatedAt.toISOString(),
    });
  }
}
