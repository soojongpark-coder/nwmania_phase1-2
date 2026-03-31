/**
 * PaymentStatus — the lifecycle state of a PaymentRequest aggregate.
 *
 * ─── Full state machine ────────────────────────────────────────────────────────
 *
 *                    ┌─────────────┐
 *                    │   PENDING   │  ← initial state on creation
 *                    └──────┬──────┘
 *                           │ beginAttempt()
 *                           ▼
 *                    ┌─────────────┐
 *                    │ PROCESSING  │◀──────────────────────┐
 *                    └──────┬──────┘                       │
 *               ┌───────────┴───────────┐                  │
 *          ✓    │                  ✗    │                  │
 *               ▼                       ▼                  │
 *       ┌───────────────┐       ┌────────────┐            │
 *       │   SUCCEEDED   │       │   FAILED   │────────────┘
 *       └───────────────┘       └──────┬─────┘  beginAttempt() (retry)
 *           (terminal)                 │
 *                                      │ cancel()
 *                                      ▼
 *                               ┌────────────┐
 *                               │ CANCELLED  │  ← terminal
 *                               └────────────┘
 *
 *   cancel() is also allowed from PENDING and PROCESSING.
 *
 * ─── Terminal states ──────────────────────────────────────────────────────────
 *
 *   SUCCEEDED and CANCELLED are terminal. No further transitions are possible.
 *   FAILED is non-terminal — the buyer may retry via beginAttempt().
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value (e.g. 'PROCESSING'), not an integer ordinal.
 */
export enum PaymentStatus {
  /**
   * PaymentRequest has been created and is awaiting the first charge attempt.
   * Transitions to PROCESSING when beginAttempt() is called.
   */
  PENDING = 'PENDING',

  /**
   * A charge attempt is in flight — either a mileage deduction is being applied
   * or an external PG call is awaiting confirmation.
   * Transitions to SUCCEEDED or FAILED when the attempt concludes.
   */
  PROCESSING = 'PROCESSING',

  /**
   * The payment was fully collected.
   * TERMINAL — no further transitions allowed.
   */
  SUCCEEDED = 'SUCCEEDED',

  /**
   * The most recent charge attempt failed.
   * Non-terminal — the caller may retry via beginAttempt() up to the
   * application-layer retry limit (enforced outside this aggregate).
   */
  FAILED = 'FAILED',

  /**
   * The payment was explicitly cancelled before capture.
   * Any in-flight transaction was voided before it was committed.
   * TERMINAL — no further transitions allowed.
   */
  CANCELLED = 'CANCELLED',
}

/** States from which no further PaymentRequest transition is possible. */
export const TERMINAL_PAYMENT_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.SUCCEEDED,
  PaymentStatus.CANCELLED,
]);
