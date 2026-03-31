import { Listing, ListingSnapshot }  from '../../domain/entities/Listing.entity';
import { ListingId }                  from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }              from '../../domain/enums/ListingStatus.enum';
import { IListingRepository }         from '../../domain/repository/IListingRepository';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * In-memory implementation of IListingRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   A test double for use in:
 *     - Unit tests of Listing application services (inject instead of a real
 *       DB-backed repository).
 *     - Integration tests that focus on domain + application logic without
 *       requiring a live database connection.
 *
 *   It is NOT a production implementation. Never register it in the production
 *   DI container.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Stores snapshots (plain objects) rather than entity instances.
 *     This prevents tests from sharing mutable state between operations,
 *     mimicking the load-from-DB / save-to-DB cycle.
 *
 *   - Deep-clones snapshots on both write (save) and read (findById).
 *     A test that mutates a loaded entity does not affect the stored snapshot.
 *
 *   - Enforces optimistic concurrency via the snapshot's `version` field,
 *     identical to how the Knex implementation will behave in production.
 *
 *   - All methods are async (return Promises) so application service code
 *     written against this fake compiles and runs against the real
 *     implementation without changes.
 *
 * ─── Usage in tests ───────────────────────────────────────────────────────────
 *
 * @example
 * let repo: InMemoryListingRepository;
 *
 * beforeEach(() => { repo = new InMemoryListingRepository(); });
 *
 * it('should save and reload a listing', async () => {
 *   const listing = Listing.create({ ... });
 *   await repo.save(listing);
 *
 *   const loaded = await repo.findById(listing.id);
 *   expect(loaded?.status).toBe(ListingStatus.DRAFT);
 * });
 *
 * // Seed pre-existing state:
 * it('should find active listings for a seller', async () => {
 *   repo.seed(Listing.reconstitute({ ...snap, status: ListingStatus.ACTIVE }));
 *   const result = await repo.findBySellerId('usr_seller', { status: ListingStatus.ACTIVE });
 *   expect(result).toHaveLength(1);
 * });
 */
export class InMemoryListingRepository implements IListingRepository {
  /**
   * Internal store: maps listing ID string → snapshot (plain object).
   * Exposed as `readonly` for test inspection — do NOT mutate from outside.
   */
  readonly _store = new Map<string, ListingSnapshot>();

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async findById(id: ListingId): Promise<Listing | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    // Return a reconstituted entity from a deep clone — not the stored reference.
    return Listing.reconstitute(this.cloneSnapshot(snapshot));
  }

  async findBySellerId(
    sellerId: string,
    options?: { status?: ListingStatus; limit?: number },
  ): Promise<Listing[]> {
    return this.queryStore(
      (s) => {
        if (s.sellerId !== sellerId) return false;
        if (options?.status !== undefined && s.status !== options.status) return false;
        return true;
      },
      // Most recently created first.
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      options?.limit,
    );
  }

  async existsById(id: ListingId): Promise<boolean> {
    return this._store.has(id.value);
  }

  // ─── Writes ────────────────────────────────────────────────────────────────

  /**
   * Save a listing aggregate.
   *
   * Insert path  (version === 0): stores the snapshot and sets version to 1.
   * Update path  (version > 0):   verifies the stored version matches the
   *                                entity's version before overwriting.
   *
   * @throws ConcurrencyConflictException when the stored version does not match.
   */
  async save(listing: Listing): Promise<void> {
    const snapshot = listing.toSnapshot();
    const existing = this._store.get(snapshot.id);

    if (!existing) {
      // First save — store with version 1.
      this._store.set(snapshot.id, this.cloneSnapshot({ ...snapshot, version: 1 }));
      return;
    }

    // Optimistic concurrency check: the snapshot's version must match what is stored.
    if (existing.version !== snapshot.version) {
      throw new ConcurrencyConflictException('Listing', snapshot.id);
    }

    // Overwrite the stored snapshot with the new state, incrementing the version.
    this._store.set(
      snapshot.id,
      this.cloneSnapshot({ ...snapshot, version: existing.version + 1 }),
    );
  }

  /**
   * Targeted status update.
   *
   * Patches `status` and `updatedAt` directly on the stored snapshot without
   * loading the aggregate or incrementing the version. This mirrors a targeted
   * `UPDATE listings SET status=?, updated_at=? WHERE id=?` SQL statement.
   *
   * Does NOT fire domain events — the caller is responsible for any downstream
   * side-effects.
   *
   * Silently no-ops when the listing does not exist (consistent with how a
   * targeted SQL UPDATE with 0 affected rows behaves in production).
   */
  async updateStatus(id: ListingId, status: ListingStatus): Promise<void> {
    const existing = this._store.get(id.value);
    if (!existing) return;

    this._store.set(
      id.value,
      this.cloneSnapshot({ ...existing, status, updatedAt: new Date() }),
    );
  }

  /**
   * Targeted quantity update.
   *
   * Patches `quantity` and `updatedAt` directly on the stored snapshot without
   * loading the aggregate or incrementing the version. This mirrors a targeted
   * `UPDATE listings SET quantity=?, updated_at=? WHERE id=?` SQL statement.
   *
   * Does NOT fire domain events — the caller is responsible for any downstream
   * side-effects such as re-indexing or sold-out notification.
   *
   * Silently no-ops when the listing does not exist.
   */
  async updateQuantity(id: ListingId, quantity: number): Promise<void> {
    const existing = this._store.get(id.value);
    if (!existing) return;

    this._store.set(
      id.value,
      this.cloneSnapshot({ ...existing, quantity, updatedAt: new Date() }),
    );
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  /**
   * Seed the store with a pre-built listing without going through save().
   * Useful for setting up complex test preconditions in a single line.
   *
   * The seeded version is normalised to at least 1 (as if previously saved).
   *
   * @example
   * repo.seed(Listing.reconstitute({
   *   id: '...', status: ListingStatus.ACTIVE, version: 3, ...
   * }));
   */
  seed(listing: Listing): void {
    const snapshot = listing.toSnapshot();
    this._store.set(
      snapshot.id,
      this.cloneSnapshot({ ...snapshot, version: Math.max(snapshot.version, 1) }),
    );
  }

  /** Return the number of listings currently in the store. */
  get size(): number {
    return this._store.size;
  }

  /** Remove all entries. Call in `beforeEach` to guarantee test isolation. */
  clear(): void {
    this._store.clear();
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  /**
   * Deep-clone a snapshot so stored and loaded objects share no references.
   * Dates are explicitly reconstructed to avoid shared mutable Date instances.
   */
  private cloneSnapshot(s: ListingSnapshot): ListingSnapshot {
    return {
      ...s,
      createdAt: new Date(s.createdAt.getTime()),
      updatedAt: new Date(s.updatedAt.getTime()),
    };
  }

  /**
   * Filter, sort, and optionally limit the store contents, returning
   * reconstituted Listing entities.
   */
  private queryStore(
    predicate: (s: ListingSnapshot) => boolean,
    comparator: (a: ListingSnapshot, b: ListingSnapshot) => number,
    limit?: number,
  ): Listing[] {
    const snapshots = Array.from(this._store.values())
      .filter(predicate)
      .sort(comparator);

    const limited = limit !== undefined ? snapshots.slice(0, limit) : snapshots;

    return limited.map((s) => Listing.reconstitute(this.cloneSnapshot(s)));
  }
}
