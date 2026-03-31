import { WalletLedgerEntry, WalletLedgerEntrySnapshot } from '../../domain/entities/WalletLedgerEntry.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { LedgerEntryType } from '../../domain/enums/LedgerEntryType.enum';
import { IWalletLedgerRepository } from '../../domain/repository/IWalletLedgerRepository';

/**
 * In-memory implementation of IWalletLedgerRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Test double for application service and integration tests.
 *   Provides a queryable, append-only store of WalletLedgerEntry records.
 *
 *   NOT a production implementation.
 *
 * ─── Immutability contract ────────────────────────────────────────────────────
 *
 *   `append()` and `appendMany()` reject duplicate entry IDs, matching the
 *   behaviour of a real UNIQUE constraint on `wallet_ledger_entries.id`.
 *   Stored snapshots are frozen objects — they cannot be mutated after insertion.
 *
 * @example
 * const ledgerRepo = new InMemoryWalletLedgerRepository();
 * await ledgerRepo.append(entry);
 * const entries = await ledgerRepo.findByWalletId(walletId);
 * expect(entries).toHaveLength(1);
 */
export class InMemoryWalletLedgerRepository implements IWalletLedgerRepository {
  /**
   * Insertion-ordered list of ledger entry snapshots.
   * Exposed as readonly for test inspection — do NOT mutate from outside.
   */
  readonly _entries: WalletLedgerEntrySnapshot[] = [];

  // ─── Reads ──────────────────────────────────────────────────────────────────

  async findByWalletId(walletId: WalletId): Promise<WalletLedgerEntry[]> {
    return this._entries
      .filter((e) => e.walletId === walletId.value)
      .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())
      .map((e) => WalletLedgerEntry.reconstitute({ ...e, recordedAt: new Date(e.recordedAt.getTime()) }));
  }

  async findByWalletIdAndType(
    walletId: WalletId,
    type: LedgerEntryType,
  ): Promise<WalletLedgerEntry[]> {
    return this._entries
      .filter((e) => e.walletId === walletId.value && e.type === type)
      .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())
      .map((e) => WalletLedgerEntry.reconstitute({ ...e, recordedAt: new Date(e.recordedAt.getTime()) }));
  }

  async findByReference(
    referenceId: string,
    referenceType: string,
  ): Promise<WalletLedgerEntry[]> {
    return this._entries
      .filter(
        (e) => e.referenceId === referenceId && e.referenceType === referenceType,
      )
      .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())
      .map((e) => WalletLedgerEntry.reconstitute({ ...e, recordedAt: new Date(e.recordedAt.getTime()) }));
  }

  async latestForWallet(
    walletId: WalletId,
  ): Promise<WalletLedgerEntry | undefined> {
    const sorted = this._entries
      .filter((e) => e.walletId === walletId.value)
      .sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());

    if (sorted.length === 0) return undefined;
    const e = sorted[0];
    return WalletLedgerEntry.reconstitute({ ...e, recordedAt: new Date(e.recordedAt.getTime()) });
  }

  async countByWalletId(
    walletId: WalletId,
    type?: LedgerEntryType,
  ): Promise<number> {
    return this._entries.filter(
      (e) =>
        e.walletId === walletId.value &&
        (type === undefined || e.type === type),
    ).length;
  }

  // ─── Writes ──────────────────────────────────────────────────────────────────

  async append(entry: WalletLedgerEntry): Promise<void> {
    const snapshot = entry.toSnapshot();
    if (this._entries.some((e) => e.id === snapshot.id)) {
      throw new Error(
        `InMemoryWalletLedgerRepository: duplicate entry id "${snapshot.id}"`,
      );
    }
    // Freeze to enforce the immutability contract.
    this._entries.push(
      Object.freeze({
        ...snapshot,
        recordedAt: new Date(snapshot.recordedAt.getTime()),
      }),
    );
  }

  async appendMany(entries: WalletLedgerEntry[]): Promise<void> {
    for (const entry of entries) {
      await this.append(entry);
    }
  }

  // ─── Test helpers ─────────────────────────────────────────────────────────────

  /** Total number of ledger entries in the store. */
  get size(): number {
    return this._entries.length;
  }

  /** Remove all entries. Call in beforeEach for test isolation. */
  clear(): void {
    this._entries.length = 0;
  }
}
