import { v4 as uuidv4 } from 'uuid';
import { AggregateRoot } from '../../../../shared/domain/base/AggregateRoot';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { PaymentId } from '../value-objects/PaymentId.vo';
import { PaymentMethod, ATOMIC_PAYMENT_CHANNELS } from '../enums/PaymentMethod.enum';
import { PaymentStatus, TERMINAL_PAYMENT_STATUSES } from '../enums/PaymentStatus.enum';
import { PaymentTransaction, PaymentTransactionSnapshot } from './PaymentTransaction.entity';
import { InvalidPaymentTransitionException } from '../exceptions/InvalidPaymentTransitionException';
import {
  PaymentRequestCreated,
  PaymentAttemptStarted,
  PaymentTransactionSubmitted,
  PaymentSucceeded,
  PaymentFailed,
  PaymentCancelled,
} from '../events/PaymentEvents';

// ─── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable snapshot of a PaymentRequest aggregate.
 *
 * Designed to map to two DB tables:
 *   - `payment_requests`      — the scalar fields of this snapshot
 *   - `payment_transactions`  — the `transactions` array (joined by paymentRequestId)
 */
export interface PaymentRequestSnapshot {
  readonly id: string;
  /** The trade this payment is settling. */
  readonly tradeId: string;
  /** The user who is paying (buyer's userId). */
  readonly payerId: string;
  /** Total amount to collect, in the smallest currency unit. */
  readonly amount: number;
  readonly currency: string;
  /** The payment channel(s) chosen by the buyer. */
  readonly paymentMethod: PaymentMethod;
  readonly status: PaymentStatus;
  /**
   * ID of the transaction that is currently active (PENDING or SUBMITTED).
   * null when no attempt has been started (PENDING state) or after a terminal
   * outcome (SUCCEEDED / CANCELLED).
   */
  readonly currentTransactionId: string | null;
  /**
   * Reason for the most recent failure.
   * Populated when status is FAILED; cleared on the next beginAttempt() retry.
   */
  readonly failureReason: string | null;
  /** Optimistic concurrency version. */
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** All attempt records — active and terminal. Full audit trail. */
  readonly transactions: PaymentTransactionSnapshot[];
}

// ─── Transition table ─────────────────────────────────────────────────────────

/**
 * Declarative transition table for PaymentRequest status.
 *
 * Maps each PaymentStatus to the set of statuses it may legally transition INTO.
 * Adding a new edge is a one-line change here — no conditionals to update.
 */
const ALLOWED_TRANSITIONS: ReadonlyMap<PaymentStatus, ReadonlySet<PaymentStatus>> =
  new Map([
    [
      PaymentStatus.PENDING,
      new Set([
        PaymentStatus.PROCESSING,  // beginAttempt()
        PaymentStatus.CANCELLED,   // cancel() before first attempt
      ]),
    ],
    [
      PaymentStatus.PROCESSING,
      new Set([
        PaymentStatus.SUCCEEDED,   // recordSuccess()
        PaymentStatus.FAILED,      // recordFailure()
        PaymentStatus.CANCELLED,   // cancel() while in flight
      ]),
    ],
    [
      PaymentStatus.FAILED,
      new Set([
        PaymentStatus.PROCESSING,  // beginAttempt() — retry
        PaymentStatus.CANCELLED,   // cancel() after failure
      ]),
    ],
    // SUCCEEDED and CANCELLED are terminal.
    [PaymentStatus.SUCCEEDED, new Set()],
    [PaymentStatus.CANCELLED, new Set()],
  ]);

// ─── Aggregate Root ──────────────────────────────────────────────────────────

/**
 * PaymentRequest — aggregate root of the Payment bounded context.
 *
 * Models the lifecycle of collecting payment for a single trade. Supports
 * multiple charge attempts (retries) with a complete per-attempt audit trail
 * via PaymentTransaction entities.
 *
 * ─── Key invariants ───────────────────────────────────────────────────────────
 *
 *   1. Status transitions are only permitted via the named methods below.
 *   2. Every transition guards against illegal moves via `assertCanTransition()`.
 *   3. A new PaymentTransaction is created on each attempt; terminal transactions
 *      are never overwritten — they are the permanent audit trail.
 *   4. `recordSuccess()` and `recordFailure()` require the `transactionId` to
 *      match the current active transaction — stale webhook responses are rejected.
 *   5. Terminal requests (SUCCEEDED / CANCELLED) reject all further operations.
 *   6. No direct Wallet internals are accessed — the Payment domain communicates
 *      with the Wallet domain only via domain events (published by the app layer).
 *   7. No notification logic — the Notification domain subscribes to events.
 *
 * ─── Payment method support ───────────────────────────────────────────────────
 *
 *   MILEAGE     — fully supported in Phase 1.
 *                 Flow: beginAttempt(MILEAGE) → recordSuccess() | recordFailure()
 *                 (No SUBMITTED step — mileage deduction is synchronous.)
 *
 *   EXTERNAL_PG — stub in Phase 1; flow is fully modelled.
 *                 Flow: beginAttempt(EXTERNAL_PG) → markTransactionSubmitted()
 *                       → recordSuccess() | recordFailure() (via webhook)
 *
 *   MILEAGE_AND_PG — reserved for Phase 2 split-payment support.
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New request:       PaymentRequest.create(props)
 *   From persistence:  PaymentRequest.reconstitute(snapshot)
 *
 * @example
 * // Open a new payment request for a trade:
 * const payment = PaymentRequest.create({
 *   tradeId:       '550e8400-...',
 *   payerId:       'usr_buyer',
 *   amount:        50_000,
 *   currency:      'KRW',
 *   paymentMethod: PaymentMethod.MILEAGE,
 *   correlationId: 'corr-1',
 * });
 *
 * // Begin the first charge attempt:
 * payment.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', 'corr-2');
 *
 * // (Wallet domain confirms mileage deduction → then:)
 * payment.recordSuccess(transactionId, 'corr-3');
 *
 * // Persist and dispatch events:
 * await paymentRepo.save(payment);
 * await eventBus.publishAll(payment.pullDomainEvents());
 */
export class PaymentRequest extends AggregateRoot<PaymentId> {
  private _tradeId: string;
  private _payerId: string;
  private _amount: number;
  private _currency: string;
  private _paymentMethod: PaymentMethod;
  private _status: PaymentStatus;
  /**
   * The transaction that is currently active (PENDING or SUBMITTED).
   * null when no attempt has been started, or after a terminal outcome.
   */
  private _currentTransactionId: string | null;
  /** Reason for the most recent failure. Cleared on retry. */
  private _failureReason: string | null;
  /** All transactions (active and terminal), keyed by transactionId. */
  private _transactions: Map<string, PaymentTransaction>;
  private readonly _createdAt: Date;
  private _updatedAt: Date;

  // ─── Private constructor ──────────────────────────────────────────────────

  private constructor(snapshot: PaymentRequestSnapshot) {
    super(PaymentId.from(snapshot.id), snapshot.version);
    this._tradeId              = snapshot.tradeId;
    this._payerId              = snapshot.payerId;
    this._amount               = snapshot.amount;
    this._currency             = snapshot.currency;
    this._paymentMethod        = snapshot.paymentMethod;
    this._status               = snapshot.status;
    this._currentTransactionId = snapshot.currentTransactionId;
    this._failureReason        = snapshot.failureReason;
    this._createdAt            = new Date(snapshot.createdAt.getTime());
    this._updatedAt            = new Date(snapshot.updatedAt.getTime());
    this._transactions = new Map(
      snapshot.transactions.map((s) => [s.id, PaymentTransaction.reconstitute(s)]),
    );
  }

  // ─── Static factories ─────────────────────────────────────────────────────

  /**
   * Create a brand-new PaymentRequest in PENDING status.
   * Raises a PaymentRequestCreated domain event.
   *
   * @param props.tradeId         The trade being paid for.
   * @param props.payerId         The buyer's userId.
   * @param props.amount          Total amount to collect (positive integer, smallest unit).
   * @param props.currency        ISO 4217 currency code.
   * @param props.paymentMethod   Channel(s) to use for the charge.
   * @param props.correlationId   Request tracing ID.
   *
   * @throws DomainInvariantException if amount is not a positive integer.
   * @throws DomainInvariantException if tradeId, payerId, or currency is empty.
   */
  static create(props: {
    /** Optional: pre-generated ID. When omitted, a new UUID is generated. */
    id?: string;
    tradeId: string;
    payerId: string;
    amount: number;
    currency: string;
    paymentMethod: PaymentMethod;
    correlationId: string;
  }): PaymentRequest {
    if (!props.tradeId || props.tradeId.trim().length === 0) {
      throw new DomainInvariantException('PaymentRequest', 'tradeId must not be empty');
    }
    if (!props.payerId || props.payerId.trim().length === 0) {
      throw new DomainInvariantException('PaymentRequest', 'payerId must not be empty');
    }
    if (!props.currency || props.currency.trim().length === 0) {
      throw new DomainInvariantException('PaymentRequest', 'currency must not be empty');
    }
    if (!Number.isInteger(props.amount) || props.amount <= 0) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `amount must be a positive integer (smallest currency unit), got ${props.amount}`,
      );
    }

    const now = new Date();
    const id  = props.id ? PaymentId.from(props.id) : PaymentId.generate();

    const request = new PaymentRequest({
      id:                   id.value,
      tradeId:              props.tradeId,
      payerId:              props.payerId,
      amount:               props.amount,
      currency:             props.currency,
      paymentMethod:        props.paymentMethod,
      status:               PaymentStatus.PENDING,
      currentTransactionId: null,
      failureReason:        null,
      version:              0,
      createdAt:            now,
      updatedAt:            now,
      transactions:         [],
    });

    request.addDomainEvent(
      new PaymentRequestCreated({
        paymentId:     id.value,
        tradeId:       props.tradeId,
        payerId:       props.payerId,
        amount:        props.amount,
        currency:      props.currency,
        paymentMethod: props.paymentMethod,
        correlationId: props.correlationId,
      }),
    );

    return request;
  }

  /**
   * Reconstitute a PaymentRequest from a persistence snapshot.
   * Does NOT raise domain events — we are replaying existing state.
   */
  static reconstitute(snapshot: PaymentRequestSnapshot): PaymentRequest {
    return new PaymentRequest(snapshot);
  }

  // ─── Accessors ────────────────────────────────────────────────────────────

  get tradeId(): string             { return this._tradeId; }
  get payerId(): string             { return this._payerId; }
  get amount(): number              { return this._amount; }
  get currency(): string            { return this._currency; }
  get paymentMethod(): PaymentMethod { return this._paymentMethod; }
  get status(): PaymentStatus       { return this._status; }
  get failureReason(): string | null { return this._failureReason; }
  get createdAt(): Date             { return new Date(this._createdAt.getTime()); }
  get updatedAt(): Date             { return new Date(this._updatedAt.getTime()); }
  get isTerminal(): boolean         { return TERMINAL_PAYMENT_STATUSES.has(this._status); }

  /** Returns all transactions (any status) in creation order. */
  get transactions(): ReadonlyArray<PaymentTransaction> {
    return Array.from(this._transactions.values());
  }

  /**
   * Returns the current active transaction (PENDING or SUBMITTED).
   * null if no attempt has been started yet, or after a terminal outcome.
   */
  get currentTransaction(): PaymentTransaction | null {
    if (!this._currentTransactionId) return null;
    return this._transactions.get(this._currentTransactionId) ?? null;
  }

  /** Total number of charge attempts made so far (including terminal ones). */
  get attemptCount(): number {
    return this._transactions.size;
  }

  // ─── State transition methods ──────────────────────────────────────────────

  /**
   * Begin a charge attempt: PENDING → PROCESSING  or  FAILED → PROCESSING.
   *
   * Creates a new PaymentTransaction for this attempt. On retry, the previous
   * (failed) transaction is retained as an immutable audit record; the new one
   * becomes `currentTransaction`.
   *
   * The `failureReason` field is cleared on retry so the aggregate always
   * reflects the most recent attempt's outcome.
   *
   * @param transactionId   Caller-generated UUID for this attempt. The use case
   *                        generates this so it can pass the same ID to the
   *                        payment channel and match the response back.
   * @param channel         MILEAGE or EXTERNAL_PG. Must be consistent with
   *                        `paymentMethod` (the application layer enforces this).
   * @param amount          Amount to charge in this transaction.
   * @param currency        Must match the PaymentRequest's currency.
   * @param correlationId   Request tracing ID.
   *
   * @throws InvalidPaymentTransitionException if status is not PENDING or FAILED.
   * @throws DomainInvariantException if transactionId already exists (programming error).
   * @throws DomainInvariantException if channel is MILEAGE_AND_PG.
   * @throws DomainInvariantException if currency mismatches the request.
   */
  beginAttempt(
    transactionId: string,
    channel: PaymentMethod,
    amount: number,
    currency: string,
    correlationId: string,
  ): void {
    this.assertCanTransition(PaymentStatus.PROCESSING);

    if (!ATOMIC_PAYMENT_CHANNELS.has(channel)) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `"${channel}" is not a valid attempt channel. Use MILEAGE or EXTERNAL_PG.`,
      );
    }
    if (currency !== this._currency) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `currency mismatch: request is ${this._currency}, attempt is ${currency}`,
      );
    }
    if (this._transactions.has(transactionId)) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `transaction "${transactionId}" already exists on this payment request`,
      );
    }

    const transaction = PaymentTransaction.create({
      id:               transactionId,
      paymentRequestId: this._id.value,
      channel,
      amount,
      currency,
    });

    this._transactions.set(transactionId, transaction);
    this._currentTransactionId = transactionId;
    this._status               = PaymentStatus.PROCESSING;
    this._failureReason        = null; // clear previous failure on retry
    this._updatedAt            = new Date();

    this.addDomainEvent(
      new PaymentAttemptStarted({
        paymentId:     this._id.value,
        tradeId:       this._tradeId,
        payerId:       this._payerId,
        transactionId,
        channel,
        amount,
        currency,
        attemptNumber: this._transactions.size,
        correlationId,
      }),
    );
  }

  /**
   * Mark the current EXTERNAL_PG transaction as submitted to the gateway.
   *
   * Call this immediately after the PG API call returns (before the webhook
   * arrives). The transaction transitions PENDING → SUBMITTED.
   *
   * Not applicable to MILEAGE transactions — the deduction is synchronous.
   *
   * @param transactionId  Must match the current active transaction's ID.
   * @param pgReference    The gateway's reference ID (may be null if not yet
   *                       returned synchronously).
   * @param correlationId  Request tracing ID.
   *
   * @throws DomainInvariantException if transactionId does not match current.
   * @throws DomainInvariantException if status is not PROCESSING.
   */
  markTransactionSubmitted(
    transactionId: string,
    pgReference: string | null,
    correlationId: string,
  ): void {
    if (this._status !== PaymentStatus.PROCESSING) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `cannot "markTransactionSubmitted" — status is "${this._status}", expected PROCESSING`,
      );
    }
    const tx = this._requireCurrentTransaction(transactionId, 'markTransactionSubmitted');
    tx.markSubmitted(pgReference);
    this._updatedAt = new Date();

    this.addDomainEvent(
      new PaymentTransactionSubmitted({
        paymentId:     this._id.value,
        tradeId:       this._tradeId,
        transactionId,
        pgReference,
        correlationId,
      }),
    );
  }

  /**
   * Record that the current transaction succeeded: PROCESSING → SUCCEEDED.
   *
   * The PaymentRequest becomes terminal after this call. No further operations
   * are permitted.
   *
   * For MILEAGE: call after the wallet deduction is confirmed.
   * For EXTERNAL_PG: call after the PG webhook confirms the charge.
   *
   * @param transactionId  Must match the current active transaction's ID.
   * @param correlationId  Request tracing ID.
   *
   * @throws InvalidPaymentTransitionException if status is not PROCESSING.
   * @throws DomainInvariantException if transactionId does not match current.
   */
  recordSuccess(transactionId: string, correlationId: string): void {
    this.assertCanTransition(PaymentStatus.SUCCEEDED);
    const tx = this._requireCurrentTransaction(transactionId, 'recordSuccess');

    tx.succeed();
    this._status               = PaymentStatus.SUCCEEDED;
    this._currentTransactionId = null;
    this._updatedAt            = new Date();

    this.addDomainEvent(
      new PaymentSucceeded({
        paymentId:     this._id.value,
        tradeId:       this._tradeId,
        payerId:       this._payerId,
        transactionId,
        amount:        this._amount,
        currency:      this._currency,
        paymentMethod: this._paymentMethod,
        correlationId,
      }),
    );
  }

  /**
   * Record that the current transaction failed: PROCESSING → FAILED.
   *
   * The PaymentRequest is non-terminal after this — the caller may retry via
   * `beginAttempt()` up to the application-layer retry limit. When the limit is
   * exhausted, call `cancel()` instead.
   *
   * @param transactionId  Must match the current active transaction's ID.
   * @param reason         Human-readable failure reason (surfaced to the buyer).
   * @param correlationId  Request tracing ID.
   *
   * @throws InvalidPaymentTransitionException if status is not PROCESSING.
   * @throws DomainInvariantException if transactionId does not match current.
   */
  recordFailure(transactionId: string, reason: string, correlationId: string): void {
    this.assertCanTransition(PaymentStatus.FAILED);
    const tx = this._requireCurrentTransaction(transactionId, 'recordFailure');

    tx.fail(reason);
    this._status               = PaymentStatus.FAILED;
    this._currentTransactionId = null;
    this._failureReason        = reason;
    this._updatedAt            = new Date();

    this.addDomainEvent(
      new PaymentFailed({
        paymentId:     this._id.value,
        tradeId:       this._tradeId,
        payerId:       this._payerId,
        transactionId,
        failureReason: reason,
        paymentMethod: this._paymentMethod,
        correlationId,
      }),
    );
  }

  /**
   * Cancel the payment: PENDING | PROCESSING | FAILED → CANCELLED.
   *
   * - From PENDING: no transaction has been created; no side effects needed.
   * - From PROCESSING: the current transaction is voided (PENDING → CANCELLED).
   *   If the transaction was already SUBMITTED to an external PG, the application
   *   layer must issue a gateway void/reversal call separately (Phase 2).
   * - From FAILED: clean cancellation after a failed final attempt.
   *
   * TERMINAL — no further transitions after this.
   *
   * @param reason         Why the payment is being cancelled.
   * @param correlationId  Request tracing ID.
   *
   * @throws InvalidPaymentTransitionException if already SUCCEEDED or CANCELLED.
   */
  cancel(reason: string, correlationId: string): void {
    const previousStatus = this._status;
    this.assertCanTransition(PaymentStatus.CANCELLED);

    // Void the current transaction if one is active.
    if (this._currentTransactionId) {
      const tx = this._transactions.get(this._currentTransactionId);
      if (tx && !tx.isTerminal) {
        // SUBMITTED transactions cannot be directly cancelled — they need a
        // gateway void call. We cancel what we can; the app layer handles the rest.
        try {
          tx.cancel();
        } catch {
          // Transaction was SUBMITTED — cannot cancel directly. The domain
          // records the PaymentCancelled event so the app layer can issue a
          // gateway void. The transaction itself remains SUBMITTED until the
          // gateway confirms the void (Phase 2).
        }
      }
    }

    this._status               = PaymentStatus.CANCELLED;
    this._currentTransactionId = null;
    this._updatedAt            = new Date();

    this.addDomainEvent(
      new PaymentCancelled({
        paymentId:      this._id.value,
        tradeId:        this._tradeId,
        payerId:        this._payerId,
        reason,
        previousStatus,
        paymentMethod:  this._paymentMethod,
        correlationId,
      }),
    );
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  toSnapshot(): PaymentRequestSnapshot {
    return {
      id:                   this._id.value,
      tradeId:              this._tradeId,
      payerId:              this._payerId,
      amount:               this._amount,
      currency:             this._currency,
      paymentMethod:        this._paymentMethod,
      status:               this._status,
      currentTransactionId: this._currentTransactionId,
      failureReason:        this._failureReason,
      version:              this._version,
      createdAt:            new Date(this._createdAt.getTime()),
      updatedAt:            new Date(this._updatedAt.getTime()),
      transactions:         Array.from(this._transactions.values()).map((t) => t.toSnapshot()),
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /**
   * Verifies that transitioning to `target` is permitted from the current status.
   * Throws InvalidPaymentTransitionException if not.
   */
  private assertCanTransition(target: PaymentStatus): void {
    const allowed = ALLOWED_TRANSITIONS.get(this._status);
    if (!allowed || !allowed.has(target)) {
      throw new InvalidPaymentTransitionException(this._id.value, this._status, target);
    }
  }

  /**
   * Look up and return the current active transaction.
   * Throws DomainInvariantException if `transactionId` does not match the
   * active transaction — guards against stale webhook responses.
   */
  private _requireCurrentTransaction(
    transactionId: string,
    operation: string,
  ): PaymentTransaction {
    if (this._currentTransactionId !== transactionId) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `"${operation}": transactionId "${transactionId}" does not match ` +
          `the current active transaction "${this._currentTransactionId ?? 'none'}". ` +
          `This may indicate a stale webhook or a race condition.`,
      );
    }
    const tx = this._transactions.get(transactionId);
    if (!tx) {
      throw new DomainInvariantException(
        'PaymentRequest',
        `"${operation}": transaction "${transactionId}" not found`,
      );
    }
    return tx;
  }
}
