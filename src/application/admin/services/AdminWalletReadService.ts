import { Result }                        from '../../../shared/domain/result/Result';
import { NotFoundException }               from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                         from '../../../infrastructure/logging/Logger';
import { IWalletRepository }               from '../../../domains/wallet/domain/repository/IWalletRepository';
import { IWalletLedgerRepository }         from '../../../domains/wallet/domain/repository/IWalletLedgerRepository';
import { WalletId }                        from '../../../domains/wallet/domain/value-objects/WalletId.vo';
import {
  AdminWalletBalanceDto,
  AdminWalletLedgerDto,
  AdminReservationsByReferenceDto,
  toAdminWalletBalanceDto,
  toAdminWalletLedgerDto,
  toAdminReservationsByReferenceDto,
} from '../dtos/AdminWalletReadDtos';

/**
 * AdminWalletReadService — read-only service for admin wallet inspection.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Provides three focused read capabilities for the admin layer to inspect
 *   wallet state, fund history, and reservation activity. All methods are
 *   side-effect-free: they load data and return DTOs without mutating state.
 *
 *   Designed for operator dashboards, support workflows, and financial
 *   reconciliation tooling.
 *
 * ─── Method catalogue ─────────────────────────────────────────────────────────
 *
 *   getWalletBalance            — current balance snapshot (available / reserved / total)
 *   getLedgerEntries            — complete immutable audit trail of all balance changes
 *   getReservationsByReferenceId — cross-wallet reservation lookup by external reference
 *
 * ─── Repository responsibilities ──────────────────────────────────────────────
 *
 *   IWalletRepository
 *     - Wallet existence / identity checks  (`findById`)
 *     - Cross-wallet reservation queries    (`findReservationsByReferenceId`)
 *
 *   IWalletLedgerRepository
 *     - Dedicated audit read interface for ledger entries  (`findByWalletId`)
 *     - Separation from the aggregate write path makes the read intent explicit
 *       and allows the ledger to be moved to a separate store without touching
 *       the wallet aggregate or write repositories.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   All methods return `Result<T>`. They never throw.
 *   - `NotFoundException` (HTTP 404) when no wallet exists for the given UUID.
 *   - `getReservationsByReferenceId` never fails — an empty result is valid.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Each method creates a scoped child logger:
 *     getWalletBalance            → `{ service, method, walletId }`
 *     getLedgerEntries            → `{ service, method, walletId }`
 *     getReservationsByReferenceId → `{ service, method, referenceId }`
 *
 *   Log levels:
 *     `debug` — method entry (before any I/O)
 *     `warn`  — wallet not found
 *     `info`  — successful response assembled
 */
export class AdminWalletReadService {
  private static readonly SERVICE_NAME = 'AdminWalletReadService';

  constructor(
    private readonly _walletRepo: IWalletRepository,
    private readonly _ledgerRepo: IWalletLedgerRepository,
    private readonly _logger:     ILogger,
  ) {}

  // ─────────────────────────────────────────────────────────────────────────────
  // getWalletBalance
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the current balance snapshot for a wallet.
   *
   * Returns the available balance, reserved balance, total balance, operational
   * status, and last-modified timestamp without fetching the ledger or
   * reservations list.
   *
   * @param walletId  UUID string of the target wallet.
   * @returns         `Result.ok(AdminWalletBalanceDto)` on success.
   *                  `Result.fail(NotFoundException)` when the wallet does not exist.
   */
  async getWalletBalance(walletId: string): Promise<Result<AdminWalletBalanceDto>> {
    const log = this._logger.child({
      service:  AdminWalletReadService.SERVICE_NAME,
      method:   'getWalletBalance',
      walletId,
    });

    log.debug('Loading wallet balance');

    const wallet = await this._walletRepo.findById(WalletId.from(walletId));

    if (!wallet) {
      log.warn('Wallet not found');
      return Result.fail(new NotFoundException('Wallet', walletId));
    }

    const dto = toAdminWalletBalanceDto(wallet);

    log.info('Wallet balance assembled', {
      status:           dto.status,
      availableBalance: dto.availableBalance,
      reservedBalance:  dto.reservedBalance,
    });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getLedgerEntries
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve the full immutable audit ledger for a wallet.
   *
   * Each entry corresponds to exactly one balance-changing operation
   * (CREDIT, DEBIT, RESERVATION_CREATED, RESERVATION_RELEASED, or
   * RESERVATION_SETTLED). Entries are ordered newest-first so the most recent
   * activity is immediately visible.
   *
   * Returns an `AdminWalletLedgerDto` with `entryCount === 0` for wallets that
   * exist but have had no balance operations yet (e.g. freshly opened).
   *
   * Uses `IWalletLedgerRepository` directly — the dedicated audit read interface
   * — rather than routing through the aggregate write repository.
   *
   * @param walletId  UUID string of the target wallet.
   * @returns         `Result.ok(AdminWalletLedgerDto)` on success.
   *                  `Result.fail(NotFoundException)` when the wallet does not exist.
   */
  async getLedgerEntries(walletId: string): Promise<Result<AdminWalletLedgerDto>> {
    const log = this._logger.child({
      service:  AdminWalletReadService.SERVICE_NAME,
      method:   'getLedgerEntries',
      walletId,
    });

    log.debug('Loading wallet ledger entries');

    // Confirm the wallet exists before querying the ledger.
    const wallet = await this._walletRepo.findById(WalletId.from(walletId));

    if (!wallet) {
      log.warn('Wallet not found');
      return Result.fail(new NotFoundException('Wallet', walletId));
    }

    // IWalletLedgerRepository.findByWalletId returns entries oldest-first.
    // Reverse to newest-first for operator dashboards.
    const entries = await this._ledgerRepo.findByWalletId(wallet.id);
    const newestFirst = [...entries].reverse();

    const dto = toAdminWalletLedgerDto(walletId, newestFirst);

    log.info('Wallet ledger assembled', { entryCount: dto.entryCount });

    return Result.ok(dto);
  }

  // ─────────────────────────────────────────────────────────────────────────────
  // getReservationsByReferenceId
  // ─────────────────────────────────────────────────────────────────────────────

  /**
   * Retrieve all wallet reservations linked to an external reference ID.
   *
   * A `referenceId` is typically a tradeId or orderId. In normal operation
   * there is at most one active reservation per referenceId, but the query
   * intentionally returns all matches across all wallets so operators can
   * detect duplicates, orphaned holds, or reconciliation discrepancies.
   *
   * An empty result (`count: 0`) is a valid response when no reservations
   * have been created for the given reference — this method never returns a
   * failure result.
   *
   * Results are ordered by `reservedAt` descending (most recent first).
   *
   * @param referenceId  The external reference ID to query (e.g. a tradeId).
   * @returns            `Result.ok(AdminReservationsByReferenceDto)` always.
   *                     The DTO has `count: 0` when nothing is found.
   */
  async getReservationsByReferenceId(
    referenceId: string,
  ): Promise<Result<AdminReservationsByReferenceDto>> {
    const log = this._logger.child({
      service:     AdminWalletReadService.SERVICE_NAME,
      method:      'getReservationsByReferenceId',
      referenceId,
    });

    log.debug('Loading reservations by reference id');

    // Returns WalletReservationSnapshot[] sorted reservedAt desc. May be empty.
    const snaps = await this._walletRepo.findReservationsByReferenceId(referenceId);

    const dto = toAdminReservationsByReferenceDto(referenceId, snaps);

    log.info('Reservations by reference assembled', { count: dto.count });

    return Result.ok(dto);
  }
}
