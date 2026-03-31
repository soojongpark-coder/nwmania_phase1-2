import { PaymentMethod }            from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus }            from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentTransactionStatus } from '../../../domains/payment/domain/enums/PaymentTransactionStatus.enum';
import { IdempotencyRecordStatus }  from '../../../domains/payment/domain/idempotency/IdempotencyRecord';
import { PaymentRequest }           from '../../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentTransaction }       from '../../../domains/payment/domain/entities/PaymentTransaction.entity';
import { IdempotencyRecord }        from '../../../domains/payment/domain/idempotency/IdempotencyRecord';

/**
 * AdminPaymentReadDtos — response models for `AdminPaymentReadService`.
 *
 * ─── Design rules ─────────────────────────────────────────────────────────────
 *
 *   1. All fields are `readonly`.
 *   2. All timestamps are ISO 8601 strings — no `Date` objects cross the service
 *      boundary so callers need no runtime conversion.
 *   3. Optional / nullable values are typed as `string | null`, never `undefined`,
 *      so JSON serialisation always produces an explicit null rather than
 *      omitting the key.
 *   4. Payment-domain enum types (`PaymentStatus`, `PaymentMethod`,
 *      `PaymentTransactionStatus`, `IdempotencyRecordStatus`) are kept in the
 *      interfaces — they all belong to the Payment bounded context so there is
 *      no cross-domain coupling concern.
 *   5. Amount figures are integers in the smallest currency unit.
 *   6. No aggregate instances, value objects, or domain events cross this boundary.
 *
 * ─── DTO catalogue ────────────────────────────────────────────────────────────
 *
 *   AdminPaymentTransactionDto      — single charge attempt within a request
 *   AdminPaymentDto                 — full payment request snapshot (getPaymentById)
 *   AdminPaymentStatusEventDto      — single reconstructed status transition
 *   AdminPaymentStatusHistoryDto    — full status timeline (getPaymentStatusHistory)
 *   AdminIdempotencyStatusDto       — idempotency key record (getIdempotencyStatus)
 *
 * ─── Relationship to AdminPaymentDetailDto ────────────────────────────────────
 *
 *   `AdminPaymentDetailDto` (used by the existing admin use case) predates these
 *   DTOs and exposes raw `Date` objects for timestamps. The types here supersede
 *   it for the service-layer read API, applying the ISO 8601 string rule
 *   consistently with `AdminTradeReadDtos` and `AdminWalletReadDtos`.
 */

// ─────────────────────────────────────────────────────────────────────────────
// AdminPaymentTransactionDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single charge attempt within a `PaymentRequest`.
 *
 * Every call to `PaymentRequest.beginAttempt()` creates exactly one of these.
 * Terminal transactions are never modified — they are the permanent audit trail
 * of every charge attempt, including retries.
 *
 * Only one terminal timestamp will be non-null per transaction:
 *   - MILEAGE / synchronous: `succeededAt` or `failedAt` (no `submittedAt`)
 *   - EXTERNAL_PG / async:   `submittedAt` first, then `succeededAt` or `failedAt`
 *   - Voided before submission: `cancelledAt`
 */
export interface AdminPaymentTransactionDto {
  /** UUID — unique identifier for this charge attempt. */
  readonly transactionId: string;

  /** Payment channel used for this attempt: MILEAGE or EXTERNAL_PG. */
  readonly channel: PaymentMethod;

  /** Amount charged in this attempt, in the smallest currency unit. */
  readonly amount: number;

  /** ISO 4217 currency code (e.g. `'KRW'`). */
  readonly currency: string;

  /**
   * Current lifecycle status of this transaction.
   * PENDING → SUBMITTED (EXTERNAL_PG only) → SUCCEEDED | FAILED | CANCELLED
   */
  readonly status: PaymentTransactionStatus;

  /**
   * External payment gateway reference ID.
   * Set when the charge is submitted to the PG (EXTERNAL_PG only).
   * `null` for MILEAGE transactions and before submission.
   */
  readonly pgReference: string | null;

  /**
   * Human-readable failure reason.
   * Set when `status === FAILED`. `null` otherwise.
   */
  readonly failureReason: string | null;

  /** ISO 8601 — when this transaction was created (attempt started). */
  readonly createdAt: string;

  /** ISO 8601 — when the charge was submitted to the PG. `null` for MILEAGE or before submission. */
  readonly submittedAt: string | null;

  /** ISO 8601 — when the charge was confirmed. `null` until SUCCEEDED. */
  readonly succeededAt: string | null;

  /** ISO 8601 — when the charge was declined or errored. `null` until FAILED. */
  readonly failedAt: string | null;

  /** ISO 8601 — when the transaction was voided. `null` until CANCELLED. */
  readonly cancelledAt: string | null;
}

function toAdminPaymentTransactionDto(tx: PaymentTransaction): AdminPaymentTransactionDto {
  return {
    transactionId: tx.id,
    channel:       tx.channel,
    amount:        tx.amount,
    currency:      tx.currency,
    status:        tx.status,
    pgReference:   tx.pgReference,
    failureReason: tx.failureReason,
    createdAt:     tx.createdAt.toISOString(),
    submittedAt:   tx.submittedAt  ? tx.submittedAt.toISOString()  : null,
    succeededAt:   tx.succeededAt  ? tx.succeededAt.toISOString()  : null,
    failedAt:      tx.failedAt     ? tx.failedAt.toISOString()     : null,
    cancelledAt:   tx.cancelledAt  ? tx.cancelledAt.toISOString()  : null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminPaymentDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Full payment request snapshot returned by `AdminPaymentReadService.getPaymentById()`.
 *
 * Exposes every field an operator needs to understand the current state of a
 * payment, including the full transaction history for audit purposes.
 *
 * `transactions` are ordered oldest-first (ascending `createdAt`) so the
 * sequence of charge attempts can be read top-to-bottom.
 */
export interface AdminPaymentDto {
  /** UUID of the PaymentRequest aggregate. */
  readonly paymentId: string;

  /** UUID of the trade this payment is settling. */
  readonly tradeId: string;

  /** Platform user ID of the buyer who submitted the payment. */
  readonly payerId: string;

  /** Total amount to collect, in the smallest currency unit (e.g. 50_000 = ₩50,000). */
  readonly amount: number;

  /** ISO 4217 currency code (e.g. `'KRW'`). */
  readonly currency: string;

  /** Payment channel(s) chosen by the buyer. */
  readonly paymentMethod: PaymentMethod;

  /** Current lifecycle status of the payment request. */
  readonly status: PaymentStatus;

  /** `true` when status is SUCCEEDED or CANCELLED — no further transitions possible. */
  readonly isTerminal: boolean;

  /**
   * Human-readable reason for the most recent failure.
   * Set when `status === FAILED`. Cleared on retry. `null` otherwise.
   */
  readonly failureReason: string | null;

  /** Total number of charge attempts made so far (including failed retries). */
  readonly attemptCount: number;

  /**
   * ID of the transaction that is currently active (PENDING or SUBMITTED).
   * `null` when no attempt is in flight (PENDING state) or after a terminal outcome.
   */
  readonly currentTransactionId: string | null;

  /**
   * All charge attempts, ordered oldest-first.
   * Includes both active and terminal transactions — the full audit trail.
   */
  readonly transactions: AdminPaymentTransactionDto[];

  /** ISO 8601 — when the payment request was created. */
  readonly createdAt: string;

  /** ISO 8601 — when the payment request was last mutated. */
  readonly updatedAt: string;
}

export function toAdminPaymentDto(payment: PaymentRequest): AdminPaymentDto {
  // Sort transactions oldest-first for the chronological audit view.
  const txsSorted = [...payment.transactions].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );

  return {
    paymentId:            payment.id.value,
    tradeId:              payment.tradeId,
    payerId:              payment.payerId,
    amount:               payment.amount,
    currency:             payment.currency,
    paymentMethod:        payment.paymentMethod,
    status:               payment.status,
    isTerminal:           payment.isTerminal,
    failureReason:        payment.failureReason,
    attemptCount:         payment.attemptCount,
    currentTransactionId: payment.currentTransaction?.id ?? null,
    transactions:         txsSorted.map(toAdminPaymentTransactionDto),
    createdAt:            payment.createdAt.toISOString(),
    updatedAt:            payment.updatedAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminPaymentStatusHistoryDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single reconstructed status transition in the payment lifecycle.
 *
 * The Payment domain does not persist an explicit status-history log (unlike the
 * Trade domain's `ITradeStateHistoryRepository`). The history is instead derived
 * from the aggregate's transaction list: each transaction records the timestamps
 * of its own lifecycle transitions, which map directly onto the PaymentRequest's
 * status changes.
 */
export interface AdminPaymentStatusEventDto {
  /**
   * The PaymentRequest status that became active at `transitionedAt`.
   * Ordered sequence: PENDING → PROCESSING → SUCCEEDED | FAILED | CANCELLED
   */
  readonly status: PaymentStatus;

  /** ISO 8601 — when this status became active. */
  readonly transitionedAt: string;

  /**
   * UUID of the transaction that caused this transition.
   * `null` for the initial PENDING state and for CANCELLED when no attempt existed.
   */
  readonly transactionId: string | null;

  /**
   * Contextual note about the transition.
   * Set to the failure reason when `status === FAILED`. `null` otherwise.
   */
  readonly note: string | null;
}

/**
 * Complete status timeline for a payment, returned by
 * `AdminPaymentReadService.getPaymentStatusHistory()`.
 *
 * Events are ordered chronologically (oldest first) and are reconstructed from
 * the `PaymentRequest` aggregate's embedded transaction list. Each transaction
 * contributes the PROCESSING event when it was created, and the SUCCEEDED /
 * FAILED / CANCELLED event when it reached a terminal state.
 *
 * For payment retries, the history will show alternating PROCESSING / FAILED
 * sequences, then the final outcome — giving a complete picture of how many
 * attempts were made and when each failed.
 */
export interface AdminPaymentStatusHistoryDto {
  /** The payment whose status history is described. */
  readonly paymentId: string;

  /**
   * Chronological sequence of status transitions, oldest first.
   * Always contains at least one event (the initial PENDING).
   */
  readonly events: AdminPaymentStatusEventDto[];

  /**
   * Total number of status events.
   * Always equals `events.length`.
   */
  readonly eventCount: number;
}

/**
 * Reconstruct the full status history of a `PaymentRequest` from its
 * embedded transaction list.
 *
 * ─── Reconstruction algorithm ─────────────────────────────────────────────────
 *
 *   1. Emit PENDING at `payment.createdAt`.
 *   2. For each transaction (sorted by `createdAt` ascending):
 *      a. Emit PROCESSING at `tx.createdAt`.
 *      b. Emit the terminal status (SUCCEEDED / FAILED / CANCELLED) at the
 *         corresponding terminal timestamp on the transaction.
 *   3. If the payment is CANCELLED but no CANCELLED event has been emitted yet
 *      (i.e. cancelled from PENDING with no transactions, or cancelled while a
 *      SUBMITTED transaction could not be voided in-code), emit CANCELLED at
 *      `payment.updatedAt`.
 *   4. Sort all events by `transitionedAt` ascending for a clean timeline.
 */
export function toAdminPaymentStatusHistoryDto(
  payment: PaymentRequest,
): AdminPaymentStatusHistoryDto {
  const events: AdminPaymentStatusEventDto[] = [];

  // 1. Initial PENDING event.
  events.push({
    status:          PaymentStatus.PENDING,
    transitionedAt:  payment.createdAt.toISOString(),
    transactionId:   null,
    note:            null,
  });

  // 2. Walk each transaction in creation order.
  const txsSorted = [...payment.transactions].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );

  for (const tx of txsSorted) {
    // PROCESSING — the moment the attempt started.
    events.push({
      status:         PaymentStatus.PROCESSING,
      transitionedAt: tx.createdAt.toISOString(),
      transactionId:  tx.id,
      note:           null,
    });

    // Terminal outcome of this attempt.
    if (tx.succeededAt) {
      events.push({
        status:         PaymentStatus.SUCCEEDED,
        transitionedAt: tx.succeededAt.toISOString(),
        transactionId:  tx.id,
        note:           null,
      });
    } else if (tx.failedAt) {
      events.push({
        status:         PaymentStatus.FAILED,
        transitionedAt: tx.failedAt.toISOString(),
        transactionId:  tx.id,
        note:           tx.failureReason,
      });
    } else if (tx.cancelledAt) {
      events.push({
        status:         PaymentStatus.CANCELLED,
        transitionedAt: tx.cancelledAt.toISOString(),
        transactionId:  tx.id,
        note:           null,
      });
    }
  }

  // 3. If payment is CANCELLED but no CANCELLED event exists yet, derive from
  //    updatedAt. This covers: (a) cancelled from PENDING with no transactions,
  //    (b) cancelled while a SUBMITTED transaction could not be voided in-code.
  const hasTerminalCancelledEvent = events.some(
    (e) => e.status === PaymentStatus.CANCELLED,
  );
  if (payment.status === PaymentStatus.CANCELLED && !hasTerminalCancelledEvent) {
    events.push({
      status:         PaymentStatus.CANCELLED,
      transitionedAt: payment.updatedAt.toISOString(),
      transactionId:  null,
      note:           null,
    });
  }

  // 4. Sort chronologically (the algorithm above produces them in order, but
  //    we sort defensively in case clocks differ across attempts on test machines).
  events.sort((a, b) => a.transitionedAt.localeCompare(b.transitionedAt));

  return {
    paymentId:  payment.id.value,
    events,
    eventCount: events.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminIdempotencyStatusDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Idempotency key record returned by
 * `AdminPaymentReadService.getIdempotencyStatus()`.
 *
 * Captures the full lifecycle of an idempotency key: which payment it is
 * linked to, whether the associated use case is still in-flight (PROCESSING),
 * completed (COMPLETED with a cached response payload), or failed (FAILED,
 * key is reusable).
 *
 * The `hasPayload` flag indicates whether a `cachedPayload` is stored — the
 * payload itself is not exposed in this DTO to avoid leaking large JSON blobs
 * into admin read responses. If operators need the raw payload they can query
 * the persistence layer directly.
 *
 * Note: the repository already filters expired records — if this DTO is
 * returned, the key was valid (not expired) at the time of the query.
 * The `expiresAt` field tells operators exactly when the key will become
 * recyclable.
 */
export interface AdminIdempotencyStatusDto {
  /**
   * The raw idempotency key string supplied by the original API caller.
   * Acts as the primary key in the idempotency store.
   */
  readonly key: string;

  /** UUID of the `PaymentRequest` linked to this idempotency key. */
  readonly paymentId: string;

  /**
   * Current lifecycle status of the record:
   *   PROCESSING — the use case that created this key is still in-flight.
   *   COMPLETED  — the use case succeeded; a cached response is stored.
   *   FAILED     — the use case failed; the key may be reused for a retry.
   */
  readonly status: IdempotencyRecordStatus;

  /**
   * `true` when `status === 'COMPLETED'` and a JSON response payload is
   * cached. `false` when PROCESSING or FAILED (no payload to replay yet).
   */
  readonly hasPayload: boolean;

  /** ISO 8601 — when the PROCESSING record was first written. */
  readonly createdAt: string;

  /**
   * ISO 8601 — when the record transitioned to COMPLETED or FAILED.
   * `null` while still PROCESSING.
   */
  readonly processedAt: string | null;

  /**
   * ISO 8601 — when this key may be safely recycled.
   * Default TTL is 24 hours from `createdAt`.
   */
  readonly expiresAt: string;
}

export function toAdminIdempotencyStatusDto(
  record: IdempotencyRecord,
): AdminIdempotencyStatusDto {
  return {
    key:         record.key,
    paymentId:   record.paymentId,
    status:      record.status,
    hasPayload:  record.cachedPayload !== null,
    createdAt:   record.createdAt.toISOString(),
    processedAt: record.processedAt ? record.processedAt.toISOString() : null,
    expiresAt:   record.expiresAt.toISOString(),
  };
}
