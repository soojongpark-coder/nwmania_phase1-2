import { WalletLedgerEntry } from '../entities/WalletLedgerEntry.entity';
import { WalletId } from '../value-objects/WalletId.vo';
import { LedgerEntryType } from '../enums/LedgerEntryType.enum';

/**
 * Repository interface for WalletLedgerEntry records.
 *
 * The ledger is **append-only** — entries are never updated or deleted.
 * Every write goes through `append()` or (for batch persistence) through
 * `IWalletRepository.save()` which writes entries atomically with the wallet row.
 *
 * ─── Why a separate repository? ──────────────────────────────────────────────
 *
 *   1. Write path  — entries are created by `WalletAccount` domain methods and
 *      appended atomically by `IWalletRepository.save()`. A separate
 *      `IWalletLedgerRepository` is only needed for the audit read path.
 *
 *   2. Read path   — analytics, admin tooling, and dispute resolution need to
 *      query ledger history independently of loading the full aggregate.
 *      These queries should not go through `IWalletRepository`.
 *
 *   3. Future scalability — the ledger may be moved to a separate store
 *      (e.g. append-only event store, data warehouse sink) without changing
 *      the domain or application layer contracts.
 *
 * ─── Immutability contract ────────────────────────────────────────────────────
 *
 *   `append()` MUST reject duplicate entry IDs (matching a UNIQUE DB constraint).
 *   No update or delete methods exist on this interface by design.
 *
 * @example
 * // Read the full credit/debit history for a wallet:
 * const entries = await ledgerRepo.findByWalletId(walletId);
 *
 * // Reconstruct running balance from the ledger (audit / reconciliation):
 * const latest = entries.at(-1);
 * console.log(latest?.availableBalanceAfter.toString()); // e.g. "40000 KRW"
 */
export interface IWalletLedgerRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Retrieve all ledger entries for a wallet ordered by `recordedAt` ascending.
   *
   * Returns an empty array when the wallet has no entries.
   */
  findByWalletId(walletId: WalletId): Promise<WalletLedgerEntry[]>;

  /**
   * Retrieve ledger entries for a wallet filtered by entry type.
   * Returns entries ordered by `recordedAt` ascending.
   *
   * @example
   * // All credits for reconciliation:
   * const credits = await ledgerRepo.findByWalletIdAndType(id, LedgerEntryType.CREDIT);
   */
  findByWalletIdAndType(
    walletId: WalletId,
    type: LedgerEntryType,
  ): Promise<WalletLedgerEntry[]>;

  /**
   * Retrieve all ledger entries associated with a given external reference.
   *
   * @param referenceId    The external ID (e.g. tradeId, withdrawalId).
   * @param referenceType  The namespace (e.g. 'trade', 'withdrawal').
   *
   * @example
   * // All ledger rows caused by trade "trd_xyz":
   * const entries = await ledgerRepo.findByReference('trd_xyz', 'trade');
   */
  findByReference(
    referenceId: string,
    referenceType: string,
  ): Promise<WalletLedgerEntry[]>;

  /**
   * Return the most recent ledger entry for a wallet.
   * Equivalent to `findByWalletId(...).at(-1)` but avoids loading the full log.
   *
   * The `availableBalanceAfter` and `reservedBalanceAfter` of this entry are
   * the current running balance as recorded in the ledger.
   *
   * Returns `undefined` when no entries exist.
   */
  latestForWallet(walletId: WalletId): Promise<WalletLedgerEntry | undefined>;

  /**
   * Count all entries for a wallet, optionally filtered by type.
   * Useful for rate-limiting or audit assertions.
   */
  countByWalletId(walletId: WalletId, type?: LedgerEntryType): Promise<number>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Append a single ledger entry.
   *
   * In the Knex implementation this is called inside the same transaction
   * as `IWalletRepository.save()`. In tests it may be called directly.
   *
   * @throws Error when an entry with the same `id` already exists.
   * @throws DatabaseException on infrastructure failure.
   */
  append(entry: WalletLedgerEntry): Promise<void>;

  /**
   * Append multiple ledger entries in a single call.
   * Entries must all belong to the same wallet (same `walletId`).
   *
   * Used by `IWalletRepository.save()` to persist a batch of entries
   * produced during a single unit of work.
   *
   * @throws Error when any entry ID is a duplicate.
   * @throws DatabaseException on infrastructure failure.
   */
  appendMany(entries: WalletLedgerEntry[]): Promise<void>;
}
