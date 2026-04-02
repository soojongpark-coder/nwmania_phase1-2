import { WalletAccount, WalletAccountSnapshot } from '../../domain/entities/WalletAccount.entity';
import { WalletLedgerEntry } from '../../domain/entities/WalletLedgerEntry.entity';
import { WalletReservationSnapshot } from '../../domain/entities/WalletReservation.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { WalletStatus } from '../../domain/enums/WalletStatus.enum';
import { IWalletRepository } from '../../domain/repository/IWalletRepository';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * In-memory implementation of IWalletRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Test double for use in:
 *     - Unit tests of wallet application services.
 *     - Integration tests that focus on domain + application logic without
 *       requiring a live database.
 *
 *   NOT a production implementation. Never register in the production DI container.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Stores snapshots (plain objects), not entity instances, so tests cannot
 *     accidentally share mutable state between operations — mimicking the
 *     real load-from-DB / save-to-DB cycle.
 *   - Deep-clones snapshots on both write (save) and read (findById) to prevent
 *     tests from mutating stored state.
 *   - Enforces optimistic concurrency via the snapshot's `version` field.
 *   - `save()` atomically calls `wallet.pullNewLedgerEntries()` and stores them
 *     in `_ledgerEntries` — matching the contract of the Knex implementation.
 *
 * @example
 * const repo = new InMemoryWalletRepository();
 * const wallet = WalletAccount.open({ userId: 'usr_1', currency: 'KRW', correlationId: 'c' });
 * await repo.save(wallet);
 *
 * const loaded = await repo.findById(wallet.id);
 * expect(loaded?.balance.available.isZero).toBe(true);
 */
export class InMemoryWalletRepository implements IWalletRepository {
  /**
   * Wallet snapshots keyed by walletId string.
   * Exposed as readonly for test inspection — do NOT mutate from outside.
   */
  readonly _store = new Map<string, WalletAccountSnapshot>();

  /**
   * Ledger entries collected atomically during `save()`.
   * Keyed by entry ID. Exposed for test inspection.
   */
  readonly _ledgerEntries = new Map<string, ReturnType<WalletLedgerEntry['toSnapshot']>>();

  // ─── Reads ──────────────────────────────────────────────────────────────────

  async findById(id: WalletId): Promise<WalletAccount | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    return WalletAccount.reconstitute(this._cloneSnapshot(snapshot));
  }

  async findByUserId(
    userId: string,
    currency: string,
  ): Promise<WalletAccount | undefined> {
    for (const snapshot of this._store.values()) {
      if (
        snapshot.userId === userId &&
        snapshot.currency === currency.toUpperCase()
      ) {
        return WalletAccount.reconstitute(this._cloneSnapshot(snapshot));
      }
    }
    return undefined;
  }

  async getBalance(
    id: WalletId,
  ): Promise<{ available: Money; reserved: Money } | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    return {
      available: Money.of(snapshot.availableBalance, snapshot.currency),
      reserved:  Money.of(snapshot.reservedBalance,  snapshot.currency),
    };
  }

  async getStatus(id: WalletId): Promise<WalletStatus | undefined> {
    return this._store.get(id.value)?.status;
  }

  async existsById(id: WalletId): Promise<boolean> {
    return this._store.has(id.value);
  }

  async existsByUserId(userId: string, currency: string): Promise<boolean> {
    for (const snapshot of this._store.values()) {
      if (
        snapshot.userId === userId &&
        snapshot.currency === currency.toUpperCase()
      ) {
        return true;
      }
    }
    return false;
  }

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a WalletAccount aggregate.
   *
   * Insert path  (version === 0): store snapshot with version 1.
   * Update path  (version > 0):  verify stored version matches; increment on success.
   *
   * Atomically persists all new ledger entries from `wallet.pullNewLedgerEntries()`.
   *
   * @throws ConcurrencyConflictException on version mismatch.
   */
  async save(wallet: WalletAccount): Promise<void> {
    const snapshot = wallet.toSnapshot();
    const existing = this._store.get(snapshot.id);

    if (!existing) {
      this._store.set(
        snapshot.id,
        this._cloneSnapshot({ ...snapshot, version: 1 }),
      );
    } else {
      if (existing.version !== snapshot.version) {
        throw new ConcurrencyConflictException('WalletAccount', snapshot.id);
      }
      this._store.set(
        snapshot.id,
        this._cloneSnapshot({ ...snapshot, version: existing.version + 1 }),
      );
    }

    // Atomically persist any new ledger entries produced during this operation.
    for (const entry of wallet.pullNewLedgerEntries()) {
      const entrySnapshot = entry.toSnapshot();
      if (this._ledgerEntries.has(entrySnapshot.id)) {
        throw new Error(
          `InMemoryWalletRepository: duplicate ledger entry id "${entrySnapshot.id}"`,
        );
      }
      // Freeze to enforce immutability — ledger entries are write-once.
      this._ledgerEntries.set(entrySnapshot.id, Object.freeze({ ...entrySnapshot }));
    }
  }

  // ─── Admin / audit reads ─────────────────────────────────────────────────────

  /**
   * Return ledger entries for a wallet, sorted by recordedAt descending.
   * Reconstitutes each entry from its stored snapshot.
   */
  async findLedgerEntriesByWalletId(
    walletId: WalletId,
    limit?: number,
  ): Promise<WalletLedgerEntry[]> {
    const entries: WalletLedgerEntry[] = [];

    for (const snap of this._ledgerEntries.values()) {
      if (snap.walletId === walletId.value) {
        entries.push(WalletLedgerEntry.reconstitute({ ...snap }));
      }
    }

    // Sort most-recent first.
    entries.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());

    return limit !== undefined ? entries.slice(0, limit) : entries;
  }

  /**
   * Scan all wallet snapshots for reservations whose referenceId matches.
   * Results are sorted by reservedAt descending (most recent first).
   */
  async findReservationsByReferenceId(
    referenceId: string,
  ): Promise<WalletReservationSnapshot[]> {
    const results: WalletReservationSnapshot[] = [];

    for (const walletSnap of this._store.values()) {
      for (const r of walletSnap.reservations) {
        if (r.referenceId === referenceId) {
          results.push({
            ...r,
            expiresAt:   r.expiresAt  ? new Date(r.expiresAt.getTime())  : undefined,
            reservedAt:  new Date(r.reservedAt.getTime()),
            settledAt:   r.settledAt  ? new Date(r.settledAt.getTime())  : undefined,
            releasedAt:  r.releasedAt ? new Date(r.releasedAt.getTime()) : undefined,
            expiredAt:   r.expiredAt  ? new Date(r.expiredAt.getTime())  : undefined,
          });
        }
      }
    }

    results.sort((a, b) => b.reservedAt.getTime() - a.reservedAt.getTime());

    return results;
  }

  // ─── Test helpers ────────────────────────────────────────────────────────────

  /**
   * Seed a wallet directly without going through save().
   * Useful for pre-loading complex test preconditions in a single line.
   * The wallet is stored at version 1 (as if already persisted once).
   */
  seed(wallet: WalletAccount): void {
    const snapshot = wallet.toSnapshot();
    this._store.set(
      snapshot.id,
      this._cloneSnapshot({ ...snapshot, version: Math.max(snapshot.version, 1) }),
    );
  }

  /** Number of wallets in the store. */
  get size(): number {
    return this._store.size;
  }

  /** Number of ledger entries stored across all wallets. */
  get ledgerSize(): number {
    return this._ledgerEntries.size;
  }

  /** Remove all entries. Call in beforeEach for test isolation. */
  clear(): void {
    this._store.clear();
    this._ledgerEntries.clear();
  }

  // ─── Private helpers ─────────────────────────────────────────────────────────

  /**
   * Deep-clone a WalletAccountSnapshot so stored and loaded objects share no references.
   * Dates and nested reservation arrays are explicitly cloned.
   */
  private _cloneSnapshot(s: WalletAccountSnapshot): WalletAccountSnapshot {
    return {
      ...s,
      createdAt:    new Date(s.createdAt.getTime()),
      updatedAt:    new Date(s.updatedAt.getTime()),
      reservations: s.reservations.map((r) => ({
        ...r,
        expiresAt:   r.expiresAt  ? new Date(r.expiresAt.getTime())  : undefined,
        reservedAt:  new Date(r.reservedAt.getTime()),
        settledAt:   r.settledAt  ? new Date(r.settledAt.getTime())  : undefined,
        releasedAt:  r.releasedAt ? new Date(r.releasedAt.getTime()) : undefined,
        expiredAt:   r.expiredAt  ? new Date(r.expiredAt.getTime())  : undefined,
      })),
    };
  }
}
