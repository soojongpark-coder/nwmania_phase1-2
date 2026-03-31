import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { PaymentStatus } from '../enums/PaymentStatus.enum';

/**
 * Raised when a PaymentRequest aggregate method is called that would move the
 * payment into a status that is not reachable from the current status.
 *
 * This is the primary guard for the PaymentRequest state machine. Every
 * transition method calls `assertCanTransition()` which throws this exception
 * when the guard fails.
 *
 * ─── HTTP mapping ─────────────────────────────────────────────────────────────
 *
 *   HTTP 422 Unprocessable Entity (inherited from DomainException).
 *   The message is safe to surface directly to the API caller.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Logged at WARN by ErrorLogger — expected business condition, not a bug.
 *
 * @example
 * // Thrown automatically when recordSuccess() is called but status is not PROCESSING:
 * const payment = PaymentRequest.create({ ... });   // status = PENDING
 * payment.recordSuccess('tx-1', 'corr-1');           // throws
 *
 * // To surface as Result.fail() in an application service:
 * try {
 *   payment.recordSuccess(transactionId, correlationId);
 * } catch (err) {
 *   if (err instanceof InvalidPaymentTransitionException) {
 *     return Result.fail(err);
 *   }
 *   throw err;
 * }
 */
export class InvalidPaymentTransitionException extends DomainException {
  readonly code = 'INVALID_PAYMENT_TRANSITION';

  /** The status the payment was in when the illegal transition was attempted. */
  readonly fromStatus: PaymentStatus;

  /** The status that was illegally requested. */
  readonly toStatus: PaymentStatus;

  /** The payment request's identity — useful for correlating with logs. */
  readonly paymentId: string;

  constructor(paymentId: string, from: PaymentStatus, to: PaymentStatus) {
    super(
      `PaymentRequest "${paymentId}": transition from "${from}" to "${to}" is not permitted.`,
    );
    this.paymentId  = paymentId;
    this.fromStatus = from;
    this.toStatus   = to;
  }
}
