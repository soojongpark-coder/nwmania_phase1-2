import { Entity } from '../../../../shared/domain/base/Entity';
import { ReservationStatus, TERMINAL_RESERVATION_STATUSES } from '../enums/ReservationStatus.enum';
import { Money } from '../value-objects/Money.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable representation of a WalletReservation.
 * Used by repository implementations for persistence/reconstitution.
 */
export interface WalletReservationSnapshot {
  readonly id: string;
  readonly walletId: string;
  readonly amount: number;
  readonly currency: string;
  readonly status: ReservationStatus;
  /**
   * External identifier for the operation that created this reservation.
   * Examples: tradeId, orderId.
   */
  readonly referenceId: string;
  /**
   * Namespace for the referenceId.
   * Examples: 'trade', 'order', 'manual_hold'.
   */
  readonly referenceType: string;
  /** Optional expiry time. Background jobs expire reservations past this timestamp. */
  readonly expiresAt: Date | undefined;
  readonly reservedAt: Date;
  /** Set when the reservation transitions to SETTLED. */
  readonly settledAt: Date | undefined;
  /** Set when the reservation transitions to RELEASED. */
  readonly releasedAt: Date | undefined;
  /** Set when the reservation transitions to EXPIRED. */
  readonly expiredAt: Date | undefined;
}

// ─── Entity ──────────────────────────────────────────────────────────────────

/**
 * WalletReservation — a hold placed on a portion of a wallet's available funds.
 *
 * ─── Role in the domain model ─────────────────────────────────────────────────
 *
 *   Reservations are owned by the WalletAccount aggregate.
 *   They are NOT an aggregate root — do not create or persist them independently.
 *   WalletAccount creates them, manages their status transitions, and includes
 *   them in its snapshot for atomic persistence.
 *
 * ─── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *   Created via WalletReservation.create() inside WalletAccount.reserve().
 *   Transitions to SETTLED via WalletAccount.settleReservation().
 *   Transitions to RELEASED via WalletAccount.releaseReservation().
 *   Transitions to EXPIRED by a background job when expiresAt is past.
 *
 *   All transitions are terminal — once a reservation leaves ACTIVE, it
 *   cannot be modified further.
 *
 * ─── No-trade-specific logic ─────────────────────────────────────────────────
 *
 *   This entity has no knowledge of Trade, Payment, or any other domain.
 *   The `referenceId` / `referenceType` fields carry that context opaquely.
 *
 * @example
 * // Created by WalletAccount.reserve():
 * const reservation = WalletReservation.create({
 *   walletId:      wallet.id.value,
 *   amount:        Money.of(10_000, 'KRW'),
 *   referenceId:   'trd_xyz',
 *   referenceType: 'trade',
 *   expiresAt:     new Date(Date.now() + 24 * 60 * 60 * 1000),
 * });
 *
 * // Later, when the trade completes:
 * reservation.settle();   // status → SETTLED, settledAt set
 *
 * // Or if the trade is cancelled:
 * reservation.release();  // status → RELEASED, releasedAt set
 */
export class WalletReservation extends Entity<string> {
  private _status: ReservationStatus;
  private readonly _walletId: string;
  private readonly _amount: Money;
  private readonly _referenceId: string;
  private readonly _referenceType: string;
  private readonly _expiresAt: Date | undefined;
  private readonly _reservedAt: Date;
  private _settledAt: Date | undefined;
  private _releasedAt: Date | undefined;
  private _expiredAt: Date | undefined;

  private constructor(snapshot: WalletReservationSnapshot) {
    super(snapshot.id);
    this._status        = snapshot.status;
    this._walletId      = snapshot.walletId;
    this._amount        = Money.of(snapshot.amount, snapshot.currency);
    this._referenceId   = snapshot.referenceId;
    this._referenceType = snapshot.referenceType;
    this._expiresAt     = snapshot.expiresAt ? new Date(snapshot.expiresAt.getTime()) : undefined;
    this._reservedAt    = new Date(snapshot.reservedAt.getTime());
    this._settledAt     = snapshot.settledAt  ? new Date(snapshot.settledAt.getTime())  : undefined;
    this._releasedAt    = snapshot.releasedAt ? new Date(snapshot.releasedAt.getTime()) : undefined;
    this._expiredAt     = snapshot.expiredAt  ? new Date(snapshot.expiredAt.getTime())  : undefined;
  }

  // ─── Static factories ───────────────────────────────────────────────────────

  /**
   * Create a new ACTIVE reservation.
   * Called exclusively by WalletAccount.reserve().
   */
  static create(props: {
    id: string;
    walletId: string;
    amount: Money;
    referenceId: string;
    referenceType: string;
    expiresAt?: Date;
  }): WalletReservation {
    return new WalletReservation({
      id:            props.id,
      walletId:      props.walletId,
      amount:        props.amount.amount,
      currency:      props.amount.currency,
      status:        ReservationStatus.ACTIVE,
      referenceId:   props.referenceId,
      referenceType: props.referenceType,
      expiresAt:     props.expiresAt,
      reservedAt:    new Date(),
      settledAt:     undefined,
      releasedAt:    undefined,
      expiredAt:     undefined,
    });
  }

  /**
   * Reconstitute a WalletReservation from a persistence snapshot.
   * Used exclusively by repository implementations.
   */
  static reconstitute(snapshot: WalletReservationSnapshot): WalletReservation {
    return new WalletReservation(snapshot);
  }

  // ─── Lifecycle transitions ──────────────────────────────────────────────────

  /**
   * Finalise the reservation: held funds have been disbursed.
   * Transitions ACTIVE → SETTLED.
   *
   * @throws DomainInvariantException if not currently ACTIVE.
   */
  settle(): void {
    this.assertIsActive('settle');
    this._status = ReservationStatus.SETTLED;
    this._settledAt = new Date();
  }

  /**
   * Cancel the reservation: held funds are returned to available balance.
   * Transitions ACTIVE → RELEASED.
   *
   * @throws DomainInvariantException if not currently ACTIVE.
   */
  release(): void {
    this.assertIsActive('release');
    this._status = ReservationStatus.RELEASED;
    this._releasedAt = new Date();
  }

  /**
   * Mark the reservation as expired by a background job.
   * Held funds are returned to available balance.
   * Transitions ACTIVE → EXPIRED.
   *
   * @throws DomainInvariantException if not currently ACTIVE.
   */
  expire(): void {
    this.assertIsActive('expire');
    this._status = ReservationStatus.EXPIRED;
    this._expiredAt = new Date();
  }

  // ─── Accessors ──────────────────────────────────────────────────────────────

  get status(): ReservationStatus          { return this._status; }
  get walletId(): string                   { return this._walletId; }
  get amount(): Money                      { return this._amount; }
  get referenceId(): string                { return this._referenceId; }
  get referenceType(): string              { return this._referenceType; }
  get expiresAt(): Date | undefined        { return this._expiresAt ? new Date(this._expiresAt.getTime()) : undefined; }
  get reservedAt(): Date                   { return new Date(this._reservedAt.getTime()); }
  get settledAt(): Date | undefined        { return this._settledAt  ? new Date(this._settledAt.getTime())  : undefined; }
  get releasedAt(): Date | undefined       { return this._releasedAt ? new Date(this._releasedAt.getTime()) : undefined; }
  get expiredAt(): Date | undefined        { return this._expiredAt  ? new Date(this._expiredAt.getTime())  : undefined; }
  get isActive(): boolean                  { return this._status === ReservationStatus.ACTIVE; }
  get isTerminal(): boolean                { return TERMINAL_RESERVATION_STATUSES.has(this._status); }

  // ─── Persistence ────────────────────────────────────────────────────────────

  toSnapshot(): WalletReservationSnapshot {
    return {
      id:            this._id,
      walletId:      this._walletId,
      amount:        this._amount.amount,
      currency:      this._amount.currency,
      status:        this._status,
      referenceId:   this._referenceId,
      referenceType: this._referenceType,
      expiresAt:     this._expiresAt  ? new Date(this._expiresAt.getTime())  : undefined,
      reservedAt:    new Date(this._reservedAt.getTime()),
      settledAt:     this._settledAt  ? new Date(this._settledAt.getTime())  : undefined,
      releasedAt:    this._releasedAt ? new Date(this._releasedAt.getTime()) : undefined,
      expiredAt:     this._expiredAt  ? new Date(this._expiredAt.getTime())  : undefined,
    };
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private assertIsActive(operation: string): void {
    if (this._status !== ReservationStatus.ACTIVE) {
      throw new DomainInvariantException(
        'WalletReservation',
        `cannot "${operation}" a reservation in status "${this._status}" ` +
          `(id: "${this._id}") — only ACTIVE reservations can be transitioned`,
      );
    }
  }
}
