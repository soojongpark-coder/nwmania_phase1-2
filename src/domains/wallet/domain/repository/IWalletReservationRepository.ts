import { WalletReservation } from '../entities/WalletReservation.entity';
import { WalletId } from '../value-objects/WalletId.vo';
import { ReservationStatus } from '../enums/ReservationStatus.enum';

/**
 * Repository interface for WalletReservation records.
 *
 * ─── Relationship to IWalletRepository ───────────────────────────────────────
 *
 *   WalletReservation is owned by the WalletAccount aggregate. The primary
 *   write path for reservations is through `IWalletRepository.save()`, which
 *   persists reservation status changes atomically with the wallet row.
 *
 *   `IWalletReservationRepository` exists for two purposes:
 *
 *     1. Query operations that work across wallet boundaries or need
 *        filtering by reference — without loading the full WalletAccount.
 *     2. Background jobs (expiry runner) that scan for ACTIVE reservations
 *        past their `expiresAt` timestamp and drive them to EXPIRED.
 *
 * ─── Write contract ───────────────────────────────────────────────────────────
 *
 *   `save()` on this interface updates a reservation row in isolation.
 *   It MUST be called inside the same database transaction as the
 *   corresponding WalletAccount wallet row update so that the balance and
 *   reservation status are always consistent.
 *
 *   For the in-memory implementation, both writes happen on the same Map,
 *   so atomicity is implied.
 *
 * @example
 * // Find the reservation for a specific trade before settling:
 * const reservations = await reservationRepo.findByReference('trd_xyz', 'trade');
 * const active = reservations.find(r => r.isActive);
 * if (!active) throw new NotFoundException('WalletReservation', 'trd_xyz');
 *
 * // Expire stale holds (background job):
 * const stale = await reservationRepo.findExpiredActive(new Date());
 * for (const r of stale) { ... }
 */
export interface IWalletReservationRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Load a single reservation by its ID.
   * Returns `undefined` when not found.
   */
  findById(reservationId: string): Promise<WalletReservation | undefined>;

  /**
   * Load all reservations for a wallet, optionally filtered by status.
   * Returns an empty array when none match.
   *
   * Results are ordered by `reservedAt` descending (most recent first).
   *
   * @example
   * // All active holds on a wallet:
   * const active = await repo.findByWalletId(walletId, ReservationStatus.ACTIVE);
   */
  findByWalletId(
    walletId: WalletId,
    status?: ReservationStatus,
  ): Promise<WalletReservation[]>;

  /**
   * Find all reservations linked to an external reference ID and type.
   *
   * The primary query for use-cases that need to settle or release the
   * reservation for a given trade, order, or other external operation.
   *
   * @param referenceId    e.g. tradeId, orderId
   * @param referenceType  e.g. 'trade', 'order'
   *
   * @example
   * const reservations = await repo.findByReference('trd_xyz', 'trade');
   * const active = reservations.find(r => r.isActive);
   */
  findByReference(
    referenceId: string,
    referenceType: string,
  ): Promise<WalletReservation[]>;

  /**
   * Find all ACTIVE reservations whose `expiresAt` is before `asOf`.
   *
   * Used by the background expiry job to collect stale holds.
   * Only returns reservations that have an explicit `expiresAt` set.
   *
   * @param asOf  The reference timestamp (normally `new Date()`).
   *
   * @example
   * const stale = await repo.findExpiredActive(new Date());
   * for (const r of stale) {
   *   const wallet = await walletRepo.findById(WalletId.from(r.walletId));
   *   wallet!.releaseReservation(r.id, correlationId);
   *   await walletRepo.save(wallet!);
   * }
   */
  findExpiredActive(asOf: Date): Promise<WalletReservation[]>;

  /**
   * Count active reservations for a wallet.
   * More efficient than `findByWalletId(..., ACTIVE).length`.
   */
  countActiveByWalletId(walletId: WalletId): Promise<number>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a reservation — handles both INSERT (new) and UPDATE (status change).
   *
   * Detect insert vs. update by checking whether a reservation with the same
   * ID already exists in the store.
   *
   * In the Knex implementation this MUST be called within the same transaction
   * as `IWalletRepository.save()` so that the balance and reservation status
   * remain consistent at all times.
   *
   * @throws DatabaseException on infrastructure failure.
   */
  save(reservation: WalletReservation): Promise<void>;
}
