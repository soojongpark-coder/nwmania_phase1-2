import { BaseDomainEvent } from '../../../../shared/domain/base/DomainEvent';
import { PaymentMethod } from '../enums/PaymentMethod.enum';
import { PaymentStatus } from '../enums/PaymentStatus.enum';

/**
 * Payment domain events.
 *
 * Naming convention: `payment.payment.<past-tense-verb>`
 *
 * Rules:
 *   - Every field is readonly — events are immutable facts.
 *   - No aggregate instances in the payload — only scalar values and IDs.
 *   - Include enough data so a subscriber can act without a DB query.
 *   - Amount fields are integers in the smallest currency unit.
 *   - All events carry `correlationId` from the originating request context.
 *
 * Events are collected on PaymentRequest via `addDomainEvent()` and
 * dispatched by the application layer AFTER a successful repository.save().
 *
 * ─── Event catalogue ──────────────────────────────────────────────────────────
 *
 *   PaymentRequestCreated       — new payment request opened
 *   PaymentAttemptStarted       — charge attempt initiated (new transaction)
 *   PaymentTransactionSubmitted — charge sent to external PG (async PG flow)
 *   PaymentSucceeded            — charge fully confirmed
 *   PaymentFailed               — charge attempt failed (may retry)
 *   PaymentCancelled            — payment voided before capture
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a new PaymentRequest is created (status = PENDING).
 *
 * Subscribers: Trade domain (acknowledge payment started),
 *              Audit log (payment intent recorded).
 */
export class PaymentRequestCreated extends BaseDomainEvent {
  readonly eventType = 'payment.payment.request_created';

  readonly tradeId: string;
  readonly payerId: string;
  /** Total amount to collect, in the smallest currency unit. */
  readonly amount: number;
  readonly currency: string;
  readonly paymentMethod: PaymentMethod;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    payerId: string;
    amount: number;
    currency: string;
    paymentMethod: PaymentMethod;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId       = payload.tradeId;
    this.payerId       = payload.payerId;
    this.amount        = payload.amount;
    this.currency      = payload.currency;
    this.paymentMethod = payload.paymentMethod;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a charge attempt is started (status PENDING/FAILED → PROCESSING).
 *
 * This event fires on initial attempt AND on each retry.
 *
 * Subscribers: Wallet (reserve mileage funds or initiate hold),
 *              Audit log (attempt counter incremented).
 */
export class PaymentAttemptStarted extends BaseDomainEvent {
  readonly eventType = 'payment.payment.attempt_started';

  readonly tradeId: string;
  readonly payerId: string;
  /** The specific transaction ID for this attempt. */
  readonly transactionId: string;
  /** Which channel this attempt will use. */
  readonly channel: PaymentMethod;
  /** Amount to charge in this transaction (integer, smallest currency unit). */
  readonly amount: number;
  readonly currency: string;
  /** 1-based attempt number (1 = first attempt, 2 = first retry, …). */
  readonly attemptNumber: number;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    payerId: string;
    transactionId: string;
    channel: PaymentMethod;
    amount: number;
    currency: string;
    attemptNumber: number;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId       = payload.tradeId;
    this.payerId       = payload.payerId;
    this.transactionId = payload.transactionId;
    this.channel       = payload.channel;
    this.amount        = payload.amount;
    this.currency      = payload.currency;
    this.attemptNumber = payload.attemptNumber;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when an EXTERNAL_PG transaction has been sent to the payment gateway
 * and is awaiting an asynchronous confirmation webhook.
 *
 * Not raised for MILEAGE transactions (synchronous deduction has no "submitted"
 * intermediate step).
 *
 * Subscribers: Audit log (PG reference recorded),
 *              Monitoring (set timeout alarm for missing webhook).
 */
export class PaymentTransactionSubmitted extends BaseDomainEvent {
  readonly eventType = 'payment.payment.transaction_submitted';

  readonly tradeId: string;
  /** The transaction that was submitted to the PG. */
  readonly transactionId: string;
  /**
   * The external payment gateway's reference ID.
   * Use this to look up the charge status in the PG dashboard or when
   * processing the incoming webhook.
   * May be null if the PG did not return a reference synchronously.
   */
  readonly pgReference: string | null;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    transactionId: string;
    pgReference: string | null;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId       = payload.tradeId;
    this.transactionId = payload.transactionId;
    this.pgReference   = payload.pgReference;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the payment has been fully collected (status → SUCCEEDED).
 *
 * Subscribers: Trade domain (advance trade to IN_ESCROW),
 *              Wallet (confirm the mileage deduction or hold),
 *              Notification (payment receipt to buyer).
 */
export class PaymentSucceeded extends BaseDomainEvent {
  readonly eventType = 'payment.payment.succeeded';

  readonly tradeId: string;
  readonly payerId: string;
  /** The transaction that confirmed the charge. */
  readonly transactionId: string;
  readonly amount: number;
  readonly currency: string;
  readonly paymentMethod: PaymentMethod;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    payerId: string;
    transactionId: string;
    amount: number;
    currency: string;
    paymentMethod: PaymentMethod;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId       = payload.tradeId;
    this.payerId       = payload.payerId;
    this.transactionId = payload.transactionId;
    this.amount        = payload.amount;
    this.currency      = payload.currency;
    this.paymentMethod = payload.paymentMethod;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a charge attempt fails (status → FAILED).
 *
 * The payment may still be retried — this is not a terminal event.
 * A terminal failure is indicated by `isFinalAttempt: true` (application
 * layer decides when to give up based on retry policy).
 *
 * Subscribers: Trade domain (mark payment failed → allow retry or cancel),
 *              Wallet (release the mileage reservation if one was placed),
 *              Notification (payment failure alert to buyer).
 */
export class PaymentFailed extends BaseDomainEvent {
  readonly eventType = 'payment.payment.failed';

  readonly tradeId: string;
  readonly payerId: string;
  readonly transactionId: string;
  readonly failureReason: string;
  readonly paymentMethod: PaymentMethod;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    payerId: string;
    transactionId: string;
    failureReason: string;
    paymentMethod: PaymentMethod;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId       = payload.tradeId;
    this.payerId       = payload.payerId;
    this.transactionId = payload.transactionId;
    this.failureReason = payload.failureReason;
    this.paymentMethod = payload.paymentMethod;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the payment is cancelled before capture (status → CANCELLED).
 *
 * May be triggered by:
 *   - Buyer or seller cancelling the trade while payment is in flight.
 *   - Payment timeout expiry.
 *   - Admin action.
 *
 * Subscribers: Trade domain (advance cancellation flow),
 *              Wallet (release any mileage reservation),
 *              Notification (cancellation notice).
 *
 * Note: if the payment was PROCESSING, the `previousStatus` field tells
 * subscribers whether a charge may have already been submitted to the PG
 * (in which case a void/reversal call may be required in Phase 2).
 */
export class PaymentCancelled extends BaseDomainEvent {
  readonly eventType = 'payment.payment.cancelled';

  readonly tradeId: string;
  readonly payerId: string;
  readonly reason: string;
  /** The status the payment was in before cancellation. */
  readonly previousStatus: PaymentStatus;
  readonly paymentMethod: PaymentMethod;

  constructor(payload: {
    paymentId: string;
    tradeId: string;
    payerId: string;
    reason: string;
    previousStatus: PaymentStatus;
    paymentMethod: PaymentMethod;
    correlationId: string;
  }) {
    super(payload.paymentId, payload.correlationId);
    this.tradeId        = payload.tradeId;
    this.payerId        = payload.payerId;
    this.reason         = payload.reason;
    this.previousStatus = payload.previousStatus;
    this.paymentMethod  = payload.paymentMethod;
  }
}
