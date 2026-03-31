import { v4 as uuidv4 } from 'uuid';
import { Entity } from '../../../../shared/domain/base/Entity';
import { LedgerEntryType } from '../enums/LedgerEntryType.enum';
import { Money } from '../value-objects/Money.vo';

// ─── Snapshot ────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable representation of a WalletLedgerEntry.
 * Used by repository implementations for persistence and by tests for seeding.
 *
 * Amount fields are stored as integers (smallest currency unit) so no floating
 * point ambiguity is introduced at the persistence boundary.
 */
export interface WalletLedgerEntrySnapshot {
  readonly id: string;
  readonly walletId: string;
  readonly type: LedgerEntryType;
  /** Amount involved in this entry, in smallest currency unit. */
  readonly amount: number;
  readonly currency: string;
  /** Available balance of the wallet immediately after this entry was recorded. */
  readonly availableBalanceAfter: number;
  /** Reserved balance of the wallet immediately after this entry was recorded. */
  readonly reservedBalanceAfter: number;
  /**
   * External identifier for the business operation that caused this entry.
   * Examples: tradeId, withdrawalRequestId, bonusCampaignId.
   */
  readonly referenceId: string;
  /**
   * Type/namespace of the referenceId.
   * Examples: 'trade', 'withdrawal', 'admin_credit', 'bonus'.
   */
  readonly referenceType: string;
  /** Ties this entry to the originating request for cross-domain tracing. */
  readonly correlationId: string;
  /** When this entry was written (wall-clock time at the moment of the operation). */
  readonly recordedAt: Date;
}

// ─── Entity ──────────────────────────────────────────────────────────────────

/**
 * WalletLedgerEntry — an immutable, append-only audit record of a single
 * balance-changing event on a WalletAccount.
 *
 * ─── Immutability guarantee ───────────────────────────────────────────────────
 *
 *   Once recorded, a ledger entry is NEVER modified or deleted.
 *   This makes the ledger a reliable source of truth for reconstructing
 *   balance history and auditing fund flows.
 *
 *   The entity has no mutation methods — there are only factory methods
 *   (WalletLedgerEntry.record) and read accessors.
 *
 * ─── Relationship to WalletAccount ───────────────────────────────────────────
 *
 *   WalletLedgerEntry is NOT part of the WalletAccount aggregate.
 *   It is created by WalletAccount internally and collected via
 *   `wallet.pullNewLedgerEntries()`. The repository (or application service)
 *   then persists them to a separate `wallet_ledger_entries` table in the
 *   same database transaction as the wallet row update.
 *
 * ─── Running balance ──────────────────────────────────────────────────────────
 *
 *   Each entry stores `availableBalanceAfter` and `reservedBalanceAfter` — a
 *   running snapshot of the wallet balance at the moment of this entry.
 *   This enables O(1) point-in-time balance queries without replaying the
 *   full history.
 *
 * @example
 * // Created internally by WalletAccount.credit():
 * const entry = WalletLedgerEntry.record({
 *   walletId:              wallet.id.value,
 *   type:                  LedgerEntryType.CREDIT,
 *   amount:                Money.of(10_000, 'KRW'),
 *   availableBalanceAfter: wallet.balance.available,
 *   reservedBalanceAfter:  wallet.balance.reserved,
 *   referenceId:           'dep_abc',
 *   referenceType:         'deposit',
 *   correlationId:         'corr-xyz',
 * });
 */
export class WalletLedgerEntry extends Entity<string> {
  private readonly _walletId: string;
  private readonly _type: LedgerEntryType;
  private readonly _amount: Money;
  private readonly _availableBalanceAfter: Money;
  private readonly _reservedBalanceAfter: Money;
  private readonly _referenceId: string;
  private readonly _referenceType: string;
  private readonly _correlationId: string;
  private readonly _recordedAt: Date;

  private constructor(snapshot: WalletLedgerEntrySnapshot) {
    super(snapshot.id, 1); // ledger entries are immutable — version is always 1
    this._walletId              = snapshot.walletId;
    this._type                  = snapshot.type;
    this._amount                = Money.of(snapshot.amount, snapshot.currency);
    this._availableBalanceAfter = Money.of(snapshot.availableBalanceAfter, snapshot.currency);
    this._reservedBalanceAfter  = Money.of(snapshot.reservedBalanceAfter, snapshot.currency);
    this._referenceId           = snapshot.referenceId;
    this._referenceType         = snapshot.referenceType;
    this._correlationId         = snapshot.correlationId;
    this._recordedAt            = new Date(snapshot.recordedAt.getTime());
  }

  // ─── Static factories ───────────────────────────────────────────────────────

  /**
   * Record a new ledger entry. Called exclusively by WalletAccount operations.
   * Generates a new UUID for the entry ID.
   */
  static record(props: {
    walletId: string;
    type: LedgerEntryType;
    amount: Money;
    availableBalanceAfter: Money;
    reservedBalanceAfter: Money;
    referenceId: string;
    referenceType: string;
    correlationId: string;
  }): WalletLedgerEntry {
    return new WalletLedgerEntry({
      id:                    uuidv4(),
      walletId:              props.walletId,
      type:                  props.type,
      amount:                props.amount.amount,
      currency:              props.amount.currency,
      availableBalanceAfter: props.availableBalanceAfter.amount,
      reservedBalanceAfter:  props.reservedBalanceAfter.amount,
      referenceId:           props.referenceId,
      referenceType:         props.referenceType,
      correlationId:         props.correlationId,
      recordedAt:            new Date(),
    });
  }

  /**
   * Reconstitute a WalletLedgerEntry from a persistence snapshot.
   * Used exclusively by repository implementations.
   */
  static reconstitute(snapshot: WalletLedgerEntrySnapshot): WalletLedgerEntry {
    return new WalletLedgerEntry(snapshot);
  }

  // ─── Accessors ──────────────────────────────────────────────────────────────

  get walletId(): string             { return this._walletId; }
  get type(): LedgerEntryType        { return this._type; }
  get amount(): Money                { return this._amount; }
  get availableBalanceAfter(): Money { return this._availableBalanceAfter; }
  get reservedBalanceAfter(): Money  { return this._reservedBalanceAfter; }
  get referenceId(): string          { return this._referenceId; }
  get referenceType(): string        { return this._referenceType; }
  get correlationId(): string        { return this._correlationId; }
  get recordedAt(): Date             { return new Date(this._recordedAt.getTime()); }

  // ─── Persistence ────────────────────────────────────────────────────────────

  toSnapshot(): WalletLedgerEntrySnapshot {
    return {
      id:                    this._id,
      walletId:              this._walletId,
      type:                  this._type,
      amount:                this._amount.amount,
      currency:              this._amount.currency,
      availableBalanceAfter: this._availableBalanceAfter.amount,
      reservedBalanceAfter:  this._reservedBalanceAfter.amount,
      referenceId:           this._referenceId,
      referenceType:         this._referenceType,
      correlationId:         this._correlationId,
      recordedAt:            new Date(this._recordedAt.getTime()),
    };
  }
}
