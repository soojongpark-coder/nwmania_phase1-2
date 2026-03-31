/**
 * PaymentTransactionStatus — the lifecycle state of a single PaymentTransaction.
 *
 * A PaymentTransaction represents one charge attempt (one call to a payment
 * channel). Multiple transactions may exist on a single PaymentRequest when
 * the buyer retries after failure.
 *
 * ─── Full state machine ────────────────────────────────────────────────────────
 *
 *   MILEAGE flow (synchronous deduction):
 *
 *     PENDING ──────────────────────────► SUCCEEDED
 *                    direct deduction      (mileage confirmed)
 *     PENDING ──────────────────────────► FAILED
 *                    deduction rejected    (insufficient mileage)
 *     PENDING ──────────────────────────► CANCELLED
 *                    (payment cancelled)
 *
 *   EXTERNAL_PG flow (asynchronous webhook):
 *
 *     PENDING ──► SUBMITTED ──► SUCCEEDED
 *                  (sent to PG)  (webhook: charge confirmed)
 *     PENDING ──► SUBMITTED ──► FAILED
 *                  (sent to PG)  (webhook: charge rejected)
 *
 *   Note: SUBMITTED is only used for EXTERNAL_PG transactions. Mileage
 *   transactions skip SUBMITTED entirely (deduction is synchronous).
 *
 * ─── Terminal states ──────────────────────────────────────────────────────────
 *
 *   SUCCEEDED, FAILED, and CANCELLED are all terminal for a transaction.
 *   Retrying payment creates a new PaymentTransaction — existing ones are
 *   never updated once terminal.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value (e.g. 'SUBMITTED'), not an integer ordinal.
 */
export enum PaymentTransactionStatus {
  /**
   * Transaction created, charge not yet initiated.
   * Initial state for all newly created transactions.
   */
  PENDING = 'PENDING',

  /**
   * The charge request has been sent to the external payment gateway.
   * Used only for EXTERNAL_PG transactions — mileage transactions skip this state.
   * Awaiting the gateway's synchronous response or asynchronous webhook.
   */
  SUBMITTED = 'SUBMITTED',

  /**
   * Charge confirmed by the payment channel.
   * TERMINAL — this transaction cannot be modified further.
   */
  SUCCEEDED = 'SUCCEEDED',

  /**
   * Charge was rejected or encountered an error.
   * TERMINAL — retry by creating a new PaymentTransaction on the parent request.
   */
  FAILED = 'FAILED',

  /**
   * Transaction was voided before the charge was submitted.
   * Only possible from PENDING — once submitted, use FAILED instead.
   * TERMINAL — this transaction cannot be modified further.
   */
  CANCELLED = 'CANCELLED',
}

/** States from which no further PaymentTransaction transition is possible. */
export const TERMINAL_TRANSACTION_STATUSES = new Set<PaymentTransactionStatus>([
  PaymentTransactionStatus.SUCCEEDED,
  PaymentTransactionStatus.FAILED,
  PaymentTransactionStatus.CANCELLED,
]);
