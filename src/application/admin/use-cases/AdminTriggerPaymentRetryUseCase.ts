import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }           from '../../../shared/domain/exceptions/ApplicationException';
import { EntityNotOperableException }  from '../../../shared/domain/exceptions/DomainException';
import { IPaymentRequestRepository }   from '../../../domains/payment/domain/repository/IPaymentRequestRepository';
import { PaymentId }                   from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import { PaymentStatus }               from '../../../domains/payment/domain/enums/PaymentStatus.enum';

/**
 * AdminTriggerPaymentRetryUseCase — operator-initiated retry hook (Phase 1 placeholder).
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Registers an operator's intent to retry a failed payment. In Phase 1, this
 *   use case validates the pre-conditions for a retry and acknowledges the
 *   request — but does NOT execute the charge attempt itself.
 *
 *   Actual re-execution (`PaymentRequest.beginAttempt()` + PG call) is deferred
 *   to the payment processing service in Phase 2, which will be triggered by an
 *   event or explicit orchestration hook wired up to this acknowledgment.
 *
 * ─── Pre-conditions ───────────────────────────────────────────────────────────
 *
 *   The payment MUST be in `FAILED` status. Only a FAILED payment can be
 *   retried:
 *   - PENDING    — no attempt has been made yet; no retry is needed.
 *   - PROCESSING — a charge is already in flight; retry would be a duplicate.
 *   - SUCCEEDED  — terminal; no retry is meaningful.
 *   - CANCELLED  — terminal; no retry is meaningful.
 *
 *   If the payment is in any status other than FAILED, this use case returns
 *   `EntityNotOperableException` (HTTP 422).
 *
 * ─── No aggregate mutation ────────────────────────────────────────────────────
 *
 *   This use case intentionally does NOT call `PaymentRequest.beginAttempt()`.
 *   That would start a new PROCESSING transaction and is the responsibility of
 *   the payment service (Phase 2). This use case is a read-validate-ack only.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   `NotFoundException`           (404) — payment does not exist.
 *   `EntityNotOperableException`  (422) — payment is not in FAILED status.
 */

// ─── Command ──────────────────────────────────────────────────────────────────

export interface AdminTriggerPaymentRetryCommand {
  /** UUID of the PaymentRequest to retry. */
  readonly paymentId:     string;
  /** ID of the admin user who triggered the retry (for audit logging). */
  readonly adminId:       string;
  /** Correlation ID from the originating HTTP request. */
  readonly correlationId: string;
}

// ─── Result DTO ───────────────────────────────────────────────────────────────

export interface AdminTriggerPaymentRetryResultDto {
  /** UUID of the PaymentRequest for which a retry was acknowledged. */
  readonly paymentId:     string;
  /**
   * Current status of the payment at the time of acknowledgment.
   * Will always be `FAILED` when this DTO is returned.
   */
  readonly currentStatus: PaymentStatus;
  /**
   * Human-readable acknowledgment message.
   * Communicates that retry execution is deferred to the payment service.
   */
  readonly message:       string;
}

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class AdminTriggerPaymentRetryUseCase {
  constructor(
    private readonly _paymentRepo: IPaymentRequestRepository,
  ) {}

  async execute(
    cmd: AdminTriggerPaymentRetryCommand,
  ): Promise<Result<AdminTriggerPaymentRetryResultDto>> {
    // 1. Load aggregate — 404 if not found.
    const payment = await this._paymentRepo.findById(PaymentId.from(cmd.paymentId));
    if (!payment) {
      return Result.fail(new NotFoundException('PaymentRequest', cmd.paymentId));
    }

    // 2. Validate pre-condition: only FAILED payments may be retried.
    if (payment.status !== PaymentStatus.FAILED) {
      return Result.fail(
        new EntityNotOperableException(
          'PaymentRequest',
          `payment must be in FAILED status to retry; current status is ${payment.status}`,
        ),
      );
    }

    // 3. Acknowledge the retry request. No aggregate mutation in Phase 1.
    //    Phase 2 will wire this to an event or explicit orchestration hook
    //    that calls PaymentRequest.beginAttempt() via the payment service.
    return Result.ok({
      paymentId:     payment.id.value,
      currentStatus: payment.status,
      message:
        'Retry hook acknowledged. Execution deferred to the payment processing service.',
    });
  }
}
