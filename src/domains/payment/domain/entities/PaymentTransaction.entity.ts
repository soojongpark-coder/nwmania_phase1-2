import { Entity } from '../../../../shared/domain/base/Entity';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { PaymentMethod, ATOMIC_PAYMENT_CHANNELS } from '../enums/PaymentMethod.enum';
import {
  PaymentTransactionStatus,
  TERMINAL_TRANSACTION_STATUSES,
} from '../enums/PaymentTransactionStatus.enum';

// ─── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable representation of a PaymentTransaction.
 * Used by repository implementations for persistence and reconstitution.
 */
export interface PaymentTransactionSnapshot {
  readonly id: string;
  /** The parent PaymentRequest's ID. */
  readonly paymentRequestId: string;
  /**
   * The payment channel this transaction uses.
   * Always MILEAGE or EXTERNAL_PG — never MILEAGE_AND_PG.
   */
  readonly channel: PaymentMethod;
  /** Amount charged in this transaction, in the smallest currency unit. */
  readonly amount: number;
  readonly currency: string;
  readonly status: PaymentTransactionStatus;
  /**
   * External payment gateway reference ID.
   * Set when the charge is submitted to the PG (EXTERNAL_PG transactions only).
   * Null for MILEAGE transactions and before submission.
   */
  readonly pgReference: string | null;
  /** Human-readable reason when status is FAILED. */
  readonly failureReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** Set when the transaction transitions to SUBMITTED. */
  readonly submittedAt: Date | null;
  /** Set when the transaction transitions to SUCCEEDED. */
  readonly succeededAt: Date | null;
  /** Set when the transaction transitions to FAILED. */
  readonly failedAt: Date | null;
  /** Set when the transaction transitions to CANCELLED. */
  readonly cancelledAt: Date | null;
}

// ─── Entity ──────────────────────────────────────────────────────────────────

/**
 * PaymentTransaction — a single charge attempt within a PaymentRequest.
 *
 * ─── Role in the domain model ─────────────────────────────────────────────────
 *
 *   PaymentTransactions are owned by the PaymentRequest aggregate.
 *   They are NOT aggregate roots — never create or persist them independently.
 *   The PaymentRequest creates them via `beginAttempt()` and drives their
 *   lifecycle via `markTransactionSubmitted()`, `recordSuccess()`, and
 *   `recordFailure()`.
 *
 * ─── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *   MILEAGE (synchronous):
 *     PENDING → SUCCEEDED   (deduction confirmed)
 *     PENDING → FAILED      (insufficient mileage or wallet error)
 *     PENDING → CANCELLED   (payment cancelled before deduction)
 *
 *   EXTERNAL_PG (asynchronous webhook):
 *     PENDING → SUBMITTED → SUCCEEDED   (PG webhook: charge confirmed)
 *     PENDING → SUBMITTED → FAILED      (PG webhook: charge declined)
 *     PENDING → CANCELLED               (payment cancelled before PG call)
 *
 * ─── Immutability of terminal transactions ────────────────────────────────────
 *
 *   Once a transaction is in SUCCEEDED, FAILED, or CANCELLED, no further
 *   method calls are permitted. Retrying payment creates a new transaction
 *   on the parent PaymentRequest — this one is preserved as an audit record.
 *
 * ─── No wallet internals ──────────────────────────────────────────────────────
 *
 *   This entity has no knowledge of WalletAccount, WalletReservation, or any
 *   other Wallet domain types. The `pgReference` is an opaque external string.
 *
 * @example
 * // Created exclusively by PaymentRequest.beginAttempt():
 * const tx = PaymentTransaction.create({
 *   id:               uuidv4(),
 *   paymentRequestId: payment.id.value,
 *   channel:          PaymentMethod.MILEAGE,
 *   amount:           10_000,
 *   currency:         'KRW',
 * });
 *
 * // Driven by PaymentRequest — never called directly on a detached instance:
 * tx.succeed();   // status → SUCCEEDED, succeededAt set
 */
export class PaymentTransaction extends Entity<string> {
  private readonly _paymentRequestId: string;
  private readonly _channel: PaymentMethod;
  private readonly _amount: number;
  private readonly _currency: string;
  private _status: PaymentTransactionStatus;
  private _pgReference: string | null;
  private _failureReason: string | null;
  private readonly _createdAt: Date;
  private _updatedAt: Date;
  private _submittedAt: Date | null;
  private _succeededAt: Date | null;
  private _failedAt: Date | null;
  private _cancelledAt: Date | null;

  private constructor(snapshot: PaymentTransactionSnapshot) {
    super(snapshot.id);
    this._paymentRequestId = snapshot.paymentRequestId;
    this._channel          = snapshot.channel;
    this._amount           = snapshot.amount;
    this._currency         = snapshot.currency;
    this._status           = snapshot.status;
    this._pgReference      = snapshot.pgReference;
    this._failureReason    = snapshot.failureReason;
    this._createdAt        = new Date(snapshot.createdAt.getTime());
    this._updatedAt        = new Date(snapshot.updatedAt.getTime());
    this._submittedAt      = snapshot.submittedAt  ? new Date(snapshot.submittedAt.getTime())  : null;
    this._succeededAt      = snapshot.succeededAt  ? new Date(snapshot.succeededAt.getTime())  : null;
    this._failedAt         = snapshot.failedAt     ? new Date(snapshot.failedAt.getTime())     : null;
    this._cancelledAt      = snapshot.cancelledAt  ? new Date(snapshot.cancelledAt.getTime())  : null;
  }

  // ─── Static factories ───────────────────────────────────────────────────────

  /**
   * Create a new PENDING transaction.
   * Called exclusively by `PaymentRequest.beginAttempt()`.
   *
   * @throws DomainInvariantException if channel is MILEAGE_AND_PG.
   */
  static create(props: {
    id: string;
    paymentRequestId: string;
    channel: PaymentMethod;
    amount: number;
    currency: string;
  }): PaymentTransaction {
    if (!ATOMIC_PAYMENT_CHANNELS.has(props.channel)) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `"${props.channel}" is not a valid transaction channel. ` +
          `Use MILEAGE or EXTERNAL_PG. MILEAGE_AND_PG is a request-level method only.`,
      );
    }
    if (props.amount <= 0 || !Number.isInteger(props.amount)) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `amount must be a positive integer (smallest currency unit), got ${props.amount}`,
      );
    }
    if (!props.currency || props.currency.trim().length === 0) {
      throw new DomainInvariantException('PaymentTransaction', 'currency must not be empty');
    }

    const now = new Date();
    return new PaymentTransaction({
      id:               props.id,
      paymentRequestId: props.paymentRequestId,
      channel:          props.channel,
      amount:           props.amount,
      currency:         props.currency,
      status:           PaymentTransactionStatus.PENDING,
      pgReference:      null,
      failureReason:    null,
      createdAt:        now,
      updatedAt:        now,
      submittedAt:      null,
      succeededAt:      null,
      failedAt:         null,
      cancelledAt:      null,
    });
  }

  /**
   * Reconstitute a PaymentTransaction from a persistence snapshot.
   * Used exclusively by repository implementations.
   */
  static reconstitute(snapshot: PaymentTransactionSnapshot): PaymentTransaction {
    return new PaymentTransaction(snapshot);
  }

  // ─── Lifecycle transitions ──────────────────────────────────────────────────

  /**
   * Transition PENDING → SUBMITTED.
   *
   * Used only for EXTERNAL_PG transactions — call this after the charge request
   * has been sent to the payment gateway and a response (or async webhook) is
   * awaited. Mileage transactions skip this step (deduction is synchronous).
   *
   * @param pgReference  Optional gateway reference ID returned synchronously.
   *                     May be set later via `updatePgReference()` if the PG
   *                     returns it asynchronously.
   *
   * @throws DomainInvariantException if not currently PENDING.
   * @throws DomainInvariantException if called on a MILEAGE transaction.
   */
  markSubmitted(pgReference: string | null = null): void {
    this.assertNotTerminal('markSubmitted');
    if (this._status !== PaymentTransactionStatus.PENDING) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `cannot "markSubmitted" a transaction in status "${this._status}": must be PENDING`,
      );
    }
    if (this._channel !== PaymentMethod.EXTERNAL_PG) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `"markSubmitted" is only valid for EXTERNAL_PG transactions, not ${this._channel}`,
      );
    }

    this._status      = PaymentTransactionStatus.SUBMITTED;
    this._pgReference = pgReference;
    this._submittedAt = new Date();
    this._updatedAt   = new Date();
  }

  /**
   * Transition PENDING | SUBMITTED → SUCCEEDED.
   *
   * Called when the charge is confirmed:
   *   - MILEAGE: call after the wallet deduction completes.
   *   - EXTERNAL_PG: call when the PG webhook confirms the charge.
   *
   * @throws DomainInvariantException if already terminal or in an unexpected status.
   */
  succeed(): void {
    this.assertNotTerminal('succeed');
    if (
      this._status !== PaymentTransactionStatus.PENDING &&
      this._status !== PaymentTransactionStatus.SUBMITTED
    ) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `cannot "succeed" a transaction in status "${this._status}"`,
      );
    }

    this._status      = PaymentTransactionStatus.SUCCEEDED;
    this._succeededAt = new Date();
    this._updatedAt   = new Date();
  }

  /**
   * Transition PENDING | SUBMITTED → FAILED.
   *
   * Called when the charge is declined or encounters an error:
   *   - MILEAGE: insufficient balance, wallet frozen/closed.
   *   - EXTERNAL_PG: gateway declined the charge or timed out.
   *
   * @param reason  Human-readable failure reason (safe to surface to the buyer).
   *
   * @throws DomainInvariantException if already terminal or in an unexpected status.
   */
  fail(reason: string): void {
    this.assertNotTerminal('fail');
    if (
      this._status !== PaymentTransactionStatus.PENDING &&
      this._status !== PaymentTransactionStatus.SUBMITTED
    ) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `cannot "fail" a transaction in status "${this._status}"`,
      );
    }
    if (!reason || reason.trim().length === 0) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        'failure reason must not be empty',
      );
    }

    this._status        = PaymentTransactionStatus.FAILED;
    this._failureReason = reason;
    this._failedAt      = new Date();
    this._updatedAt     = new Date();
  }

  /**
   * Transition PENDING → CANCELLED.
   *
   * The transaction was voided before any charge was submitted.
   * Only valid from PENDING — once SUBMITTED, the gateway may have already
   * processed the charge; use fail() followed by a gateway void call instead.
   *
   * @throws DomainInvariantException if not currently PENDING.
   */
  cancel(): void {
    if (this._status !== PaymentTransactionStatus.PENDING) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `cannot "cancel" a transaction in status "${this._status}": ` +
          `only PENDING transactions can be cancelled directly. ` +
          `For SUBMITTED transactions, allow the gateway to respond and then fail().`,
      );
    }

    this._status      = PaymentTransactionStatus.CANCELLED;
    this._cancelledAt = new Date();
    this._updatedAt   = new Date();
  }

  // ─── Accessors ──────────────────────────────────────────────────────────────

  get paymentRequestId(): string                  { return this._paymentRequestId; }
  get channel(): PaymentMethod                    { return this._channel; }
  get amount(): number                            { return this._amount; }
  get currency(): string                          { return this._currency; }
  get status(): PaymentTransactionStatus          { return this._status; }
  get pgReference(): string | null                { return this._pgReference; }
  get failureReason(): string | null              { return this._failureReason; }
  get createdAt(): Date                           { return new Date(this._createdAt.getTime()); }
  get updatedAt(): Date                           { return new Date(this._updatedAt.getTime()); }
  get submittedAt(): Date | null                  { return this._submittedAt  ? new Date(this._submittedAt.getTime())  : null; }
  get succeededAt(): Date | null                  { return this._succeededAt  ? new Date(this._succeededAt.getTime())  : null; }
  get failedAt(): Date | null                     { return this._failedAt     ? new Date(this._failedAt.getTime())     : null; }
  get cancelledAt(): Date | null                  { return this._cancelledAt  ? new Date(this._cancelledAt.getTime())  : null; }
  get isTerminal(): boolean                       { return TERMINAL_TRANSACTION_STATUSES.has(this._status); }

  // ─── Persistence ────────────────────────────────────────────────────────────

  toSnapshot(): PaymentTransactionSnapshot {
    return {
      id:               this._id,
      paymentRequestId: this._paymentRequestId,
      channel:          this._channel,
      amount:           this._amount,
      currency:         this._currency,
      status:           this._status,
      pgReference:      this._pgReference,
      failureReason:    this._failureReason,
      createdAt:        new Date(this._createdAt.getTime()),
      updatedAt:        new Date(this._updatedAt.getTime()),
      submittedAt:      this._submittedAt  ? new Date(this._submittedAt.getTime())  : null,
      succeededAt:      this._succeededAt  ? new Date(this._succeededAt.getTime())  : null,
      failedAt:         this._failedAt     ? new Date(this._failedAt.getTime())     : null,
      cancelledAt:      this._cancelledAt  ? new Date(this._cancelledAt.getTime())  : null,
    };
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private assertNotTerminal(operation: string): void {
    if (this.isTerminal) {
      throw new DomainInvariantException(
        'PaymentTransaction',
        `cannot "${operation}" a terminal transaction ` +
          `(id: "${this._id}", status: "${this._status}")`,
      );
    }
  }
}
