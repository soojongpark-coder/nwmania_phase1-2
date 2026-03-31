import { ApplicationException } from '../../../../shared/domain/exceptions/ApplicationException';

/**
 * Application-layer exceptions for the Payment domain.
 *
 * These are raised by Payment use cases and services when an expected, named
 * failure occurs at the application boundary. They are:
 *   - Distinct from domain exceptions (DomainException / DomainInvariantException)
 *     which fire inside the PaymentRequest aggregate.
 *   - Wrapped in Result.fail() — never thrown uncaught from a use case.
 *   - Mapped to 4xx HTTP responses by the controller layer.
 *
 * ─── Exception hierarchy (payment domain) ────────────────────────────────────
 *
 *   ApplicationException (400)
 *     └── PaymentApplicationExceptions (this file)
 *           └── DuplicatePaymentRequestException   409 — idempotency in-flight guard
 *
 *   DomainException (422) — raised inside PaymentRequest, caught by use cases
 *         └── InvalidPaymentTransitionException    422 — illegal status transition
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * A PaymentRequest creation with the same idempotency key is already in progress.
 *
 * HTTP 409 Conflict.
 *
 * Raised by PaymentIdempotencyService.beginProcessing() — and surfaced by use
 * cases — when the idempotency record for the given key is in PROCESSING status.
 * This means a concurrent request is currently creating a PaymentRequest for the
 * same key and has not yet finished.
 *
 * ─── When this is raised ──────────────────────────────────────────────────────
 *
 *   check(key) → IN_FLIGHT  : the service raises this when called by a use case
 *   beginProcessing(key)    : the service raises this as a safety net if the
 *                             key transitions to PROCESSING between check and save
 *
 * ─── Resolution ───────────────────────────────────────────────────────────────
 *
 *   The caller should wait briefly (1–2 seconds) and retry the request.
 *   If retries continue to return 409 for more than ~10 seconds, the original
 *   request likely crashed mid-flight leaving a stale PROCESSING record —
 *   contact support or wait for the TTL to expire.
 *
 *   To initiate a genuinely new payment (not a retry of the same one), use
 *   a different idempotency key.
 *
 * @example
 * // In a use case:
 * const check = await this._idempotencyService.check(key);
 * if (check.type === 'IN_FLIGHT') {
 *   return Result.fail(new DuplicatePaymentRequestException(key.value));
 * }
 *
 * // HTTP response:
 * // 409 Conflict
 * // {
 * //   "success": false,
 * //   "error": {
 * //     "code": "DUPLICATE_PAYMENT_REQUEST",
 * //     "message": "A payment request with idempotency key \"abc-123\" is already
 * //                 being processed. Retry in a few seconds, or use a different
 * //                 key for a new request."
 * //   }
 * // }
 */
export class DuplicatePaymentRequestException extends ApplicationException {
  readonly code = 'DUPLICATE_PAYMENT_REQUEST';
  readonly httpStatus = 409;

  constructor(idempotencyKey: string) {
    super(
      `A payment request with idempotency key "${idempotencyKey}" is already being processed. ` +
        `Retry in a few seconds, or use a different key for a new request.`,
    );
  }
}
