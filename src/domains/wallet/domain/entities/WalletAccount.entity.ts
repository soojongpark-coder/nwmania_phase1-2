import { v4 as uuidv4 } from 'uuid';
import { AggregateRoot } from '../../../../shared/domain/base/AggregateRoot';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { WalletId } from '../value-objects/WalletId.vo';
import { Money } from '../value-objects/Money.vo';
import { WalletBalance } from '../value-objects/WalletBalance.vo';
import { WalletStatus } from '../enums/WalletStatus.enum';
import { LedgerEntryType } from '../enums/LedgerEntryType.enum';
import { WalletLedgerEntry, WalletLedgerEntrySnapshot } from './WalletLedgerEntry.entity';
import { WalletReservation, WalletReservationSnapshot } from './WalletReservation.entity';
import { InsufficientFundsException } from '../exceptions/InsufficientFundsException';
import { WalletNotOperableException } from '../exceptions/WalletNotOperableException';
import {
  WalletOpened,
  WalletCredited,
  WalletDebited,
  WalletReservationCreated,
  WalletReservationReleased,
  WalletReservationSettled,
  WalletFrozen,
  WalletUnfrozen,
  WalletClosed,
} from '../events/WalletEvents';

// ─── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable snapshot of a WalletAccount aggregate.
 *
 * Designed to map cleanly to two DB tables:
 *   - `wallets`              — the scalar fields of this snapshot
 *   - `wallet_reservations`  — the `reservations` array (each row joined by walletId)
 *
 * Ledger entries are NOT included here — they have their own repository and
 * are pulled via `wallet.pullNewLedgerEntries()` after each mutating operation.
 */
export interface WalletAccountSnapshot {
  readonly id: string;
  readonly userId: string;
  readonly currency: string;
  readonly status: WalletStatus;
  /** Available balance in smallest currency unit. */
  readonly availableBalance: number;
  /** Reserved balance in smallest currency unit. */
  readonly reservedBalance: number;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  /**
   * All reservations for this wallet (both active and terminal).
   *
   * Phase 1: all reservations are loaded into the aggregate on reconstitution.
   * Phase 2 optimisation: load only ACTIVE reservations into the aggregate and
   * query terminal ones via a dedicated read-model / query service.
   */
  readonly reservations: WalletReservationSnapshot[];
}

// ─── Aggregate Root ──────────────────────────────────────────────────────────

/**
 * WalletAccount — aggregate root of the Wallet bounded context.
 *
 * Models a user's wallet as a small financial ledger. Every balance change
 * is immediately traceable via an immutable WalletLedgerEntry.
 *
 * ─── Key invariants ───────────────────────────────────────────────────────────
 *
 *   1. Debit / reserve operations require available >= amount.
 *   2. No operation (except unfreeze/close) is permitted on a FROZEN wallet.
 *   3. No operation at all is permitted on a CLOSED wallet.
 *   4. Closing requires zero total balance and no active reservations.
 *   5. Every balance-mutating operation produces exactly one WalletLedgerEntry.
 *   6. The wallet is single-currency — all Money arguments must match.
 *
 * ─── Ledger entries ───────────────────────────────────────────────────────────
 *
 *   WalletAccount keeps a private `_newLedgerEntries` queue. After every
 *   mutating operation the queue grows by one entry. The repository pulls
 *   this queue (via `pullNewLedgerEntries()`) and persists the entries to
 *   `wallet_ledger_entries` in the same transaction as the wallet row update.
 *   This guarantees the audit trail is never missing an entry.
 *
 * ─── Domain events ────────────────────────────────────────────────────────────
 *
 *   Domain events are pulled via `pullDomainEvents()` (from AggregateRoot) and
 *   dispatched to the event bus AFTER the repository transaction commits.
 *   This prevents publishing events for failed operations.
 *
 * ─── No trade-specific logic ──────────────────────────────────────────────────
 *
 *   This aggregate has no knowledge of Trade, Payment, or any other domain.
 *   `referenceId` / `referenceType` carry that context opaquely.
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New wallet:        WalletAccount.open(props)
 *   From persistence:  WalletAccount.reconstitute(snapshot)
 *
 * @example
 * // Open a new wallet:
 * const wallet = WalletAccount.open({ userId: 'usr_abc', currency: 'KRW', correlationId: 'corr-1' });
 *
 * // Credit it:
 * wallet.credit(Money.of(50_000, 'KRW'), { referenceId: 'dep_1', referenceType: 'deposit' }, 'corr-2');
 *
 * // Reserve funds for a trade:
 * wallet.reserve('res_1', Money.of(10_000, 'KRW'), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, 'corr-3');
 *
 * // After a successful trade, settle the reservation:
 * wallet.settleReservation('res_1', 'corr-4');
 *
 * // Persist:
 * await walletRepo.save(wallet);   // saves wallet + new ledger entries atomically
 */
export class WalletAccount extends AggregateRoot<WalletId> {
  private _userId: string;
  private _status: WalletStatus;
  private _balance: WalletBalance;
  private _currency: string;
  private _createdAt: Date;
  private _updatedAt: Date;

  /**
   * All reservations keyed by reservationId.
   * Includes ACTIVE and terminal (settled/released/expired) reservations.
   */
  private _reservations: Map<string, WalletReservation>;

  /**
   * Queue of ledger entries created during this unit of work.
   * Pulled by the repository and persisted atomically with the wallet row.
   */
  private readonly _newLedgerEntries: WalletLedgerEntry[] = [];

  // ─── Private constructor ─────────────────────────────────────────────────

  private constructor(snapshot: WalletAccountSnapshot) {
    super(WalletId.from(snapshot.id), snapshot.version);
    this._userId    = snapshot.userId;
    this._status    = snapshot.status;
    this._currency  = snapshot.currency;
    this._balance   = WalletBalance.of(
      Money.of(snapshot.availableBalance, snapshot.currency),
      Money.of(snapshot.reservedBalance, snapshot.currency),
    );
    this._createdAt = new Date(snapshot.createdAt.getTime());
    this._updatedAt = new Date(snapshot.updatedAt.getTime());
    this._reservations = new Map(
      snapshot.reservations.map((s) => [s.id, WalletReservation.reconstitute(s)]),
    );
  }

  // ─── Static factories ────────────────────────────────────────────────────

  /**
   * Open a brand-new wallet for a user.
   * The wallet starts ACTIVE with a zero balance.
   * Raises a WalletOpened domain event.
   *
   * @throws DomainInvariantException if currency is empty or userId is empty.
   */
  static open(props: {
    userId: string;
    currency: string;
    correlationId: string;
  }): WalletAccount {
    if (!props.userId || props.userId.trim().length === 0) {
      throw new DomainInvariantException('WalletAccount', 'userId must not be empty');
    }

    const now = new Date();
    const id  = WalletId.generate();

    const wallet = new WalletAccount({
      id:               id.value,
      userId:           props.userId.trim(),
      currency:         props.currency,
      status:           WalletStatus.ACTIVE,
      availableBalance: 0,
      reservedBalance:  0,
      version:          0,
      createdAt:        now,
      updatedAt:        now,
      reservations:     [],
    });

    wallet.addDomainEvent(
      new WalletOpened({
        walletId:      id.value,
        userId:        props.userId,
        currency:      props.currency,
        openedAt:      now,
        correlationId: props.correlationId,
      }),
    );

    return wallet;
  }

  /**
   * Reconstitute a WalletAccount from a persistence snapshot.
   * Does NOT raise domain events — we are replaying existing state.
   */
  static reconstitute(snapshot: WalletAccountSnapshot): WalletAccount {
    return new WalletAccount(snapshot);
  }

  // ─── Accessors ────────────────────────────────────────────────────────────

  get userId(): string        { return this._userId; }
  get status(): WalletStatus  { return this._status; }
  get balance(): WalletBalance { return this._balance; }
  get currency(): string      { return this._currency; }
  get createdAt(): Date       { return new Date(this._createdAt.getTime()); }
  get updatedAt(): Date       { return new Date(this._updatedAt.getTime()); }
  get isActive(): boolean     { return this._status === WalletStatus.ACTIVE; }

  /** Returns ACTIVE reservations only. */
  get activeReservations(): ReadonlyArray<WalletReservation> {
    return Array.from(this._reservations.values()).filter((r) => r.isActive);
  }

  /** Returns all reservations (any status). */
  get allReservations(): ReadonlyArray<WalletReservation> {
    return Array.from(this._reservations.values());
  }

  // ─── Balance operations ───────────────────────────────────────────────────

  /**
   * Credit the wallet: increase available balance.
   *
   * @param amount        Positive Money in the wallet's currency.
   * @param ref           External reference for the audit ledger.
   * @param correlationId Request correlation ID for tracing.
   *
   * @throws WalletNotOperableException if the wallet is FROZEN or CLOSED.
   * @throws DomainInvariantException on currency mismatch or zero amount.
   */
  credit(
    amount: Money,
    ref: { referenceId: string; referenceType: string },
    correlationId: string,
  ): void {
    this.assertOperable('credit');
    this.assertCurrency(amount, 'credit');
    this.assertPositiveAmount(amount, 'credit');

    this._balance   = this._balance.credit(amount);
    this._updatedAt = new Date();

    this._recordLedgerEntry(LedgerEntryType.CREDIT, amount, ref, correlationId);

    this.addDomainEvent(
      new WalletCredited({
        walletId:              this._id.value,
        userId:                this._userId,
        amount:                amount.amount,
        currency:              amount.currency,
        availableBalanceAfter: this._balance.available.amount,
        referenceId:           ref.referenceId,
        referenceType:         ref.referenceType,
        correlationId,
      }),
    );
  }

  /**
   * Debit the wallet: decrease available balance.
   *
   * @param amount        Positive Money in the wallet's currency.
   * @param ref           External reference for the audit ledger.
   * @param correlationId Request correlation ID for tracing.
   *
   * @throws WalletNotOperableException if the wallet is FROZEN or CLOSED.
   * @throws InsufficientFundsException if available < amount.
   * @throws DomainInvariantException on currency mismatch.
   */
  debit(
    amount: Money,
    ref: { referenceId: string; referenceType: string },
    correlationId: string,
  ): void {
    this.assertOperable('debit');
    this.assertCurrency(amount, 'debit');
    this.assertPositiveAmount(amount, 'debit');

    if (amount.isGreaterThan(this._balance.available)) {
      throw new InsufficientFundsException(
        this._id.value,
        amount,
        this._balance.available,
      );
    }

    this._balance   = this._balance.debit(amount);
    this._updatedAt = new Date();

    this._recordLedgerEntry(LedgerEntryType.DEBIT, amount, ref, correlationId);

    this.addDomainEvent(
      new WalletDebited({
        walletId:              this._id.value,
        userId:                this._userId,
        amount:                amount.amount,
        currency:              amount.currency,
        availableBalanceAfter: this._balance.available.amount,
        referenceId:           ref.referenceId,
        referenceType:         ref.referenceType,
        correlationId,
      }),
    );
  }

  // ─── Reservation operations ───────────────────────────────────────────────

  /**
   * Create a reservation: move `amount` from available to reserved.
   *
   * A reservation represents a hold on funds — they remain in the wallet but
   * cannot be spent or reserved again until the reservation is settled or released.
   *
   * @param reservationId A caller-supplied ID (e.g. a UUID generated by the use case).
   * @param amount        Positive Money in the wallet's currency.
   * @param ref           External reference (e.g. tradeId / 'trade').
   * @param expiresAt     Optional expiry time. A background job expires stale holds.
   * @param correlationId Request correlation ID for tracing.
   *
   * @throws WalletNotOperableException if the wallet is FROZEN or CLOSED.
   * @throws InsufficientFundsException if available < amount.
   * @throws DomainInvariantException on currency mismatch or duplicate reservationId.
   */
  reserve(
    reservationId: string,
    amount: Money,
    ref: { referenceId: string; referenceType: string },
    expiresAt: Date | undefined,
    correlationId: string,
  ): void {
    this.assertOperable('reserve');
    this.assertCurrency(amount, 'reserve');
    this.assertPositiveAmount(amount, 'reserve');

    if (this._reservations.has(reservationId)) {
      throw new DomainInvariantException(
        'WalletAccount',
        `reservation "${reservationId}" already exists`,
      );
    }

    if (amount.isGreaterThan(this._balance.available)) {
      throw new InsufficientFundsException(
        this._id.value,
        amount,
        this._balance.available,
      );
    }

    const reservation = WalletReservation.create({
      id:            reservationId,
      walletId:      this._id.value,
      amount,
      referenceId:   ref.referenceId,
      referenceType: ref.referenceType,
      expiresAt,
    });

    this._reservations.set(reservationId, reservation);
    this._balance   = this._balance.reserve(amount);
    this._updatedAt = new Date();

    this._recordLedgerEntry(LedgerEntryType.RESERVATION_CREATED, amount, ref, correlationId);

    this.addDomainEvent(
      new WalletReservationCreated({
        walletId:               this._id.value,
        userId:                 this._userId,
        reservationId,
        amount:                 amount.amount,
        currency:               amount.currency,
        availableBalanceAfter:  this._balance.available.amount,
        reservedBalanceAfter:   this._balance.reserved.amount,
        referenceId:            ref.referenceId,
        referenceType:          ref.referenceType,
        expiresAt,
        correlationId,
      }),
    );
  }

  /**
   * Release a reservation: return the held amount to available balance.
   * Transitions the reservation ACTIVE → RELEASED.
   *
   * @throws DomainInvariantException if the reservation is not found.
   * @throws DomainInvariantException if the reservation is not ACTIVE.
   */
  releaseReservation(reservationId: string, correlationId: string): void {
    const reservation = this._getActiveReservation(reservationId, 'release');

    reservation.release();
    this._balance   = this._balance.releaseReservation(reservation.amount);
    this._updatedAt = new Date();

    this._recordLedgerEntry(
      LedgerEntryType.RESERVATION_RELEASED,
      reservation.amount,
      { referenceId: reservation.referenceId, referenceType: reservation.referenceType },
      correlationId,
    );

    this.addDomainEvent(
      new WalletReservationReleased({
        walletId:              this._id.value,
        userId:                this._userId,
        reservationId,
        amount:                reservation.amount.amount,
        currency:              reservation.amount.currency,
        availableBalanceAfter: this._balance.available.amount,
        referenceId:           reservation.referenceId,
        correlationId,
      }),
    );
  }

  /**
   * Settle a reservation: the held amount leaves the wallet permanently.
   * Transitions the reservation ACTIVE → SETTLED.
   *
   * The counterparty wallet receives a separate CREDIT operation (managed by
   * the Payment domain or a use case) — this aggregate only removes the funds.
   *
   * @throws DomainInvariantException if the reservation is not found or not ACTIVE.
   */
  settleReservation(reservationId: string, correlationId: string): void {
    const reservation = this._getActiveReservation(reservationId, 'settle');

    reservation.settle();
    this._balance   = this._balance.settleReservation(reservation.amount);
    this._updatedAt = new Date();

    this._recordLedgerEntry(
      LedgerEntryType.RESERVATION_SETTLED,
      reservation.amount,
      { referenceId: reservation.referenceId, referenceType: reservation.referenceType },
      correlationId,
    );

    this.addDomainEvent(
      new WalletReservationSettled({
        walletId:             this._id.value,
        userId:               this._userId,
        reservationId,
        amount:               reservation.amount.amount,
        currency:             reservation.amount.currency,
        reservedBalanceAfter: this._balance.reserved.amount,
        referenceId:          reservation.referenceId,
        correlationId,
      }),
    );
  }

  // ─── Status operations ────────────────────────────────────────────────────

  /**
   * Freeze the wallet: block all credit, debit, and reserve operations.
   * Transitions ACTIVE → FROZEN.
   *
   * @throws WalletNotOperableException if already FROZEN or CLOSED.
   */
  freeze(reason: string, correlationId: string): void {
    if (this._status !== WalletStatus.ACTIVE) {
      throw new WalletNotOperableException(this._id.value, this._status, 'freeze');
    }

    this._status    = WalletStatus.FROZEN;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new WalletFrozen({
        walletId:      this._id.value,
        userId:        this._userId,
        reason,
        frozenAt:      this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Unfreeze the wallet: restore normal operations.
   * Transitions FROZEN → ACTIVE.
   *
   * @throws WalletNotOperableException if not currently FROZEN.
   */
  unfreeze(correlationId: string): void {
    if (this._status !== WalletStatus.FROZEN) {
      throw new WalletNotOperableException(this._id.value, this._status, 'unfreeze');
    }

    this._status    = WalletStatus.ACTIVE;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new WalletUnfrozen({
        walletId:      this._id.value,
        userId:        this._userId,
        unfrozenAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Permanently close the wallet.
   * Transitions ACTIVE or FROZEN → CLOSED.
   *
   * Closing is only permitted when:
   *   - Total balance (available + reserved) is zero.
   *   - There are no ACTIVE reservations.
   *
   * @throws WalletNotOperableException if already CLOSED.
   * @throws DomainInvariantException if balance is non-zero or active reservations exist.
   */
  close(correlationId: string): void {
    if (this._status === WalletStatus.CLOSED) {
      throw new WalletNotOperableException(this._id.value, this._status, 'close');
    }

    if (!this._balance.total.isZero) {
      throw new DomainInvariantException(
        'WalletAccount',
        `cannot close wallet "${this._id.value}" — total balance is non-zero ` +
          `(${this._balance.total.toString()})`,
      );
    }

    const activeCount = this.activeReservations.length;
    if (activeCount > 0) {
      throw new DomainInvariantException(
        'WalletAccount',
        `cannot close wallet "${this._id.value}" — ` +
          `${activeCount} active reservation(s) must be settled or released first`,
      );
    }

    this._status    = WalletStatus.CLOSED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new WalletClosed({
        walletId:      this._id.value,
        userId:        this._userId,
        closedAt:      this._updatedAt,
        correlationId,
      }),
    );
  }

  // ─── Ledger entry queue ───────────────────────────────────────────────────

  /**
   * Pull all pending ledger entries and clear the internal queue.
   *
   * Called by the repository after a successful save() to persist the entries
   * to `wallet_ledger_entries` in the same transaction as the wallet row update.
   * The caller MUST persist these atomically — if the wallet save fails, neither
   * the wallet nor the ledger entries should be written.
   *
   * @example
   * await walletRepo.save(wallet);                          // saves wallet + ledger
   * const events = wallet.pullDomainEvents();               // then dispatch events
   * await eventBus.publishAll(events);
   */
  pullNewLedgerEntries(): WalletLedgerEntry[] {
    const entries = [...this._newLedgerEntries];
    this._newLedgerEntries.length = 0;
    return entries;
  }

  /** Peek at pending ledger entries without clearing (useful for testing). */
  peekNewLedgerEntries(): ReadonlyArray<WalletLedgerEntry> {
    return this._newLedgerEntries;
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  /**
   * Produce a plain snapshot of the aggregate's current state.
   *
   * Called exclusively by repository implementations to map the aggregate to
   * its persistence representation. Domain logic must never call this.
   *
   * Note: the snapshot includes ALL reservations (ACTIVE + terminal) so the
   * repository has the full picture in one call. In Phase 2 this can be
   * optimised to separate the two into different queries.
   */
  toSnapshot(): WalletAccountSnapshot {
    return {
      id:               this._id.value,
      userId:           this._userId,
      currency:         this._currency,
      status:           this._status,
      availableBalance: this._balance.available.amount,
      reservedBalance:  this._balance.reserved.amount,
      version:          this._version,
      createdAt:        new Date(this._createdAt.getTime()),
      updatedAt:        new Date(this._updatedAt.getTime()),
      reservations:     Array.from(this._reservations.values()).map((r) => r.toSnapshot()),
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  /** Assert the wallet is in a state that allows the given operation. */
  private assertOperable(operation: string): void {
    if (this._status !== WalletStatus.ACTIVE) {
      throw new WalletNotOperableException(this._id.value, this._status, operation);
    }
  }

  /** Assert the Money amount uses the wallet's currency. */
  private assertCurrency(amount: Money, operation: string): void {
    if (amount.currency !== this._currency) {
      throw new DomainInvariantException(
        'WalletAccount',
        `"${operation}" currency mismatch: wallet is ${this._currency}, ` +
          `amount is ${amount.currency}`,
      );
    }
  }

  /** Assert the amount is strictly positive. */
  private assertPositiveAmount(amount: Money, operation: string): void {
    if (amount.isZero) {
      throw new DomainInvariantException(
        'WalletAccount',
        `"${operation}" amount must be greater than zero`,
      );
    }
  }

  /** Find a reservation and assert it is ACTIVE. */
  private _getActiveReservation(
    reservationId: string,
    operation: string,
  ): WalletReservation {
    const reservation = this._reservations.get(reservationId);
    if (!reservation) {
      throw new DomainInvariantException(
        'WalletAccount',
        `reservation "${reservationId}" not found`,
      );
    }
    if (!reservation.isActive) {
      throw new DomainInvariantException(
        'WalletAccount',
        `cannot "${operation}" reservation "${reservationId}" — ` +
          `status is ${reservation.status} (must be ACTIVE)`,
      );
    }
    return reservation;
  }

  /** Create and queue a ledger entry for the current operation. */
  private _recordLedgerEntry(
    type: LedgerEntryType,
    amount: Money,
    ref: { referenceId: string; referenceType: string },
    correlationId: string,
  ): void {
    const entry = WalletLedgerEntry.record({
      walletId:              this._id.value,
      type,
      amount,
      availableBalanceAfter: this._balance.available,
      reservedBalanceAfter:  this._balance.reserved,
      referenceId:           ref.referenceId,
      referenceType:         ref.referenceType,
      correlationId,
    });
    this._newLedgerEntries.push(entry);
  }
}
