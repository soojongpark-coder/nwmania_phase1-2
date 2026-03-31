import { WalletAccount } from '../entities/WalletAccount.entity';
import { WalletLedgerEntry } from '../entities/WalletLedgerEntry.entity';
import { WalletReservationSnapshot } from '../entities/WalletReservation.entity';
import { WalletId } from '../value-objects/WalletId.vo';
import { WalletStatus } from '../enums/WalletStatus.enum';
import { Money } from '../value-objects/Money.vo';

/**
 * Repository interface for the WalletAccount aggregate.
 *
 * Lives in the **domain layer** — it is an abstract contract, not an
 * implementation. Concrete implementations (Knex-backed, in-memory fake) live
 * in `<domain>/infrastructure/persistence/` and are injected at startup.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   - Load a WalletAccount aggregate by identity.
 *   - Load a WalletAccount aggregate by userId (one wallet per currency per user).
 *   - Persist a WalletAccount after domain methods have been called on it.
 *     The implementation MUST also atomically persist any new ledger entries
 *     pulled from `wallet.pullNewLedgerEntries()`.
 *   - Support lightweight balance and status queries used by read paths.
 *
 * ─── Atomicity contract ───────────────────────────────────────────────────────
 *
 *   `save()` MUST atomically write:
 *     1. The updated wallet row (balance, status, version).
 *     2. All new WalletLedgerEntry rows from `wallet.pullNewLedgerEntries()`.
 *     3. The updated reservation rows (settle/release/expire status changes).
 *
 *   If any part fails the entire write must be rolled back. Ledger entries
 *   must never be missing for a committed balance change.
 *
 * ─── Optimistic concurrency ───────────────────────────────────────────────────
 *
 *   `save()` MUST enforce optimistic locking using the aggregate's `version`
 *   field. If the row was modified since the aggregate was loaded, the
 *   implementation must throw `ConcurrencyConflictException`.
 *
 * @example
 * const wallet = await walletRepo.findById(WalletId.from(id));
 * if (!wallet) throw new NotFoundException('Wallet', id);
 *
 * wallet.credit(amount, ref, correlationId);
 * await walletRepo.save(wallet);   // writes wallet + ledger entries atomically
 *
 * await eventBus.publishAll(wallet.pullDomainEvents());
 */
export interface IWalletRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Load a WalletAccount aggregate by its identity.
   *
   * Returns `undefined` when no wallet exists with the given ID.
   * The application layer is responsible for throwing `NotFoundException`.
   */
  findById(id: WalletId): Promise<WalletAccount | undefined>;

  /**
   * Load a WalletAccount by the owning user ID and currency.
   *
   * Phase 1 model: one wallet per user per currency.
   * Returns `undefined` when no matching wallet exists.
   *
   * @example
   * const wallet = await repo.findByUserId('usr_abc', 'KRW');
   */
  findByUserId(userId: string, currency: string): Promise<WalletAccount | undefined>;

  /**
   * Return just the current available and reserved balances without loading
   * the full aggregate (no reservations list, no domain events).
   *
   * Used by read-only endpoints and pre-check guards.
   * Returns `undefined` when the wallet does not exist.
   *
   * @example
   * const balance = await repo.getBalance(WalletId.from(id));
   * if (!balance || balance.available.isLessThan(amount)) { ... }
   */
  getBalance(id: WalletId): Promise<{ available: Money; reserved: Money } | undefined>;

  /**
   * Return the operational status of a wallet without loading the full aggregate.
   * Returns `undefined` when the wallet does not exist.
   */
  getStatus(id: WalletId): Promise<WalletStatus | undefined>;

  /**
   * Check whether a wallet exists without loading it.
   * More efficient than `findById` when only presence is needed.
   */
  existsById(id: WalletId): Promise<boolean>;

  /**
   * Check whether a wallet exists for the given user and currency.
   */
  existsByUserId(userId: string, currency: string): Promise<boolean>;

  // ─── Admin / audit reads ─────────────────────────────────────────────────────

  /**
   * Return all ledger entries for a wallet, ordered by `recordedAt` descending
   * (most recent first).
   *
   * Used exclusively by admin read APIs and auditing tools.
   * Application-layer write paths use `wallet.pullNewLedgerEntries()` instead.
   *
   * @param walletId  The wallet whose ledger to fetch.
   * @param limit     Optional cap on the number of entries returned.
   *                  Phase 2: replace with cursor-based pagination.
   * @returns         Empty array when the wallet has no ledger entries.
   */
  findLedgerEntriesByWalletId(
    walletId: WalletId,
    limit?: number,
  ): Promise<WalletLedgerEntry[]>;

  /**
   * Return all reservation snapshots whose `referenceId` matches the given value,
   * across all wallets.
   *
   * Used by the admin reservation-by-reference endpoint. A `referenceId` is
   * typically a tradeId or orderId — there should be at most one matching
   * reservation per wallet in normal operation, but the API returns all of them
   * so operators can detect duplicates or reconciliation issues.
   *
   * Results are ordered by `reservedAt` descending (most recent first).
   *
   * @param referenceId  The external reference ID to match (e.g. a tradeId).
   * @returns            Empty array when no reservations match.
   */
  findReservationsByReferenceId(
    referenceId: string,
  ): Promise<WalletReservationSnapshot[]>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a WalletAccount aggregate — handles both INSERT (new) and UPDATE.
   *
   * Implementations MUST:
   *   1. Detect insert vs. update by `wallet.version === 0`.
   *   2. For updates, include `AND version = :currentVersion` in the WHERE clause.
   *   3. Increment the stored version on every successful save.
   *   4. Atomically persist all new ledger entries from `wallet.pullNewLedgerEntries()`.
   *   5. Atomically persist all reservation status changes included in the snapshot.
   *   6. Throw `ConcurrencyConflictException` when the version check fails.
   *   7. Throw `DatabaseException` on infrastructure failure.
   *
   * @throws ConcurrencyConflictException on optimistic locking conflict.
   * @throws DatabaseException on infrastructure failure.
   */
  save(wallet: WalletAccount): Promise<void>;
}
