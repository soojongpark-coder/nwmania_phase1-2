import { WalletReservation, WalletReservationSnapshot } from '../../domain/entities/WalletReservation.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { IWalletReservationRepository } from '../../domain/repository/IWalletReservationRepository';

/**
 * In-memory implementation of IWalletReservationRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Test double for use cases and background jobs that query or update
 *   reservations outside the context of loading the full WalletAccount aggregate.
 *
 *   NOT a production implementation.
 *
 * ─── Relationship to InMemoryWalletRepository ─────────────────────────────────
 *
 *   The primary write path for reservations goes through
 *   `InMemoryWalletRepository.save()`, which stores reservation snapshots
 *   inside the wallet snapshot. This separate repository is a read/write
 *   projection of those same reservation rows — it does NOT duplicate state.
 *
 *   In practice, the in-memory fake keeps its own `_store` Map. A test that
 *   uses both `InMemoryWalletRepository` and `InMemoryWalletReservationRepository`
 *   is responsible for populating both (or using `seed()` helpers), exactly as a
 *   real implementation would write to both tables in one transaction.
 *
 * @example
 * const reservationRepo = new InMemoryWalletReservationRepository();
 * await reservationRepo.save(reservation);
 * const found = await reservationRepo.findByReference('trd_xyz', 'trade');
 * expect(found).toHaveLength(1);
 */
export class InMemoryWalletReservationRepository
  implements IWalletReservationRepository
{
  /**
   * Reservation snapshots keyed by reservation ID.
   * Exposed as readonly for test inspection — do NOT mutate from outside.
   */
  readonly _store = new Map<string, WalletReservationSnapshot>();

  // ─── Reads ──────────────────────────────────────────────────────────────────

  async findById(reservationId: string): Promise<WalletReservation | undefined> {
    const snapshot = this._store.get(reservationId);
    if (!snapshot) return undefined;
    return WalletReservation.reconstitute(this._cloneSnapshot(snapshot));
  }

  async findByWalletId(
    walletId: WalletId,
    status?: ReservationStatus,
  ): Promise<WalletReservation[]> {
    return Array.from(this._store.values())
      .filter(
        (s) =>
          s.walletId === walletId.value &&
          (status === undefined || s.status === status),
      )
      .sort((a, b) => b.reservedAt.getTime() - a.reservedAt.getTime()) // newest first
      .map((s) => WalletReservation.reconstitute(this._cloneSnapshot(s)));
  }

  async findByReference(
    referenceId: string,
    referenceType: string,
  ): Promise<WalletReservation[]> {
    return Array.from(this._store.values())
      .filter(
        (s) =>
          s.referenceId === referenceId && s.referenceType === referenceType,
      )
      .sort((a, b) => b.reservedAt.getTime() - a.reservedAt.getTime())
      .map((s) => WalletReservation.reconstitute(this._cloneSnapshot(s)));
  }

  async findExpiredActive(asOf: Date): Promise<WalletReservation[]> {
    return Array.from(this._store.values())
      .filter(
        (s) =>
          s.status === ReservationStatus.ACTIVE &&
          s.expiresAt !== undefined &&
          s.expiresAt.getTime() <= asOf.getTime(),
      )
      .sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime()) // oldest first for job processing
      .map((s) => WalletReservation.reconstitute(this._cloneSnapshot(s)));
  }

  async countActiveByWalletId(walletId: WalletId): Promise<number> {
    return Array.from(this._store.values()).filter(
      (s) =>
        s.walletId === walletId.value &&
        s.status === ReservationStatus.ACTIVE,
    ).length;
  }

  // ─── Writes ──────────────────────────────────────────────────────────────────

  /**
   * Persist a reservation — INSERT when new, UPDATE when status changed.
   * Determined by whether the reservation ID already exists in the store.
   */
  async save(reservation: WalletReservation): Promise<void> {
    this._store.set(reservation.id, this._cloneSnapshot(reservation.toSnapshot()));
  }

  // ─── Test helpers ─────────────────────────────────────────────────────────────

  /**
   * Seed a reservation directly without going through save().
   * Useful for setting up test preconditions concisely.
   */
  seed(reservation: WalletReservation): void {
    this._store.set(reservation.id, this._cloneSnapshot(reservation.toSnapshot()));
  }

  /** Total number of reservations in the store. */
  get size(): number {
    return this._store.size;
  }

  /** Remove all entries. Call in beforeEach for test isolation. */
  clear(): void {
    this._store.clear();
  }

  // ─── Private helpers ─────────────────────────────────────────────────────────

  /** Deep-clone a WalletReservationSnapshot so stored and loaded objects share no references. */
  private _cloneSnapshot(s: WalletReservationSnapshot): WalletReservationSnapshot {
    return {
      ...s,
      expiresAt:  s.expiresAt  ? new Date(s.expiresAt.getTime())  : undefined,
      reservedAt: new Date(s.reservedAt.getTime()),
      settledAt:  s.settledAt  ? new Date(s.settledAt.getTime())  : undefined,
      releasedAt: s.releasedAt ? new Date(s.releasedAt.getTime()) : undefined,
      expiredAt:  s.expiredAt  ? new Date(s.expiredAt.getTime())  : undefined,
    };
  }
}
