import { Listing }       from '../entities/Listing.entity';
import { ListingId }     from '../value-objects/ListingId.vo';
import { ListingStatus } from '../enums/ListingStatus.enum';

/**
 * Repository interface for the Listing aggregate.
 *
 * Lives in the **domain layer** — it is an abstract contract, not an
 * implementation. Concrete implementations (Knex-backed, in-memory fake)
 * live in `<domain>/infrastructure/persistence/` and are injected at
 * startup via the DI container.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   - Load a Listing aggregate by identity for use-case processing.
 *   - Persist a Listing aggregate after domain methods have been called on it.
 *   - Support the query patterns needed by the Listing application layer.
 *   - Expose two targeted-update shortcuts for status and quantity that avoid
 *     loading the full aggregate (useful for batch jobs and admin tooling).
 *
 * ─── What this interface does NOT do ─────────────────────────────────────────
 *
 *   - Does not expose raw SQL, query builders, or ORM types.
 *   - Does not handle domain event dispatching — that is the application layer.
 *   - Does not cross domain boundaries (no Trade, Wallet, or Payment queries).
 *   - Does not perform search/filtering beyond what the application layer needs;
 *     full-text and faceted search belongs to a dedicated search index (Phase 3).
 *
 * ─── Primary write path ───────────────────────────────────────────────────────
 *
 *   Always prefer the full save() cycle:
 *     1. Load the aggregate via findById().
 *     2. Call the appropriate domain method (e.g. publish(), decreaseQuantity()).
 *     3. Call save() to persist the new snapshot.
 *     4. Call listing.pullDomainEvents() and dispatch via the event bus.
 *
 *   The targeted update methods (updateStatus, updateQuantity) are shortcuts that
 *   bypass domain methods and therefore do NOT fire domain events. Use them only
 *   when the application layer does not need events — e.g. bulk admin operations
 *   or background jobs that perform their own event accounting separately.
 *
 * ─── Optimistic concurrency ───────────────────────────────────────────────────
 *
 *   `save()` implementations MUST enforce optimistic locking using the
 *   aggregate's `version` field. If the stored row has been modified by another
 *   request since the aggregate was loaded, the implementation must throw
 *   `ConcurrencyConflictException` so the application layer can retry.
 *
 * @example
 * // Typical use-case pattern:
 * const listing = await listingRepo.findById(ListingId.from(id));
 * if (!listing) throw new NotFoundException('Listing', id);
 *
 * listing.publish(correlationId);
 * await listingRepo.save(listing);
 *
 * await eventBus.publishAll(listing.pullDomainEvents());
 */
export interface IListingRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Load a Listing aggregate by its identity.
   *
   * Returns `undefined` when no listing exists with the given ID.
   * The application layer is responsible for throwing `NotFoundException`
   * when the result is `undefined`.
   *
   * @example
   * const listing = await repo.findById(ListingId.from('some-uuid'));
   * if (!listing) throw new NotFoundException('Listing', id);
   */
  findById(id: ListingId): Promise<Listing | undefined>;

  /**
   * Load all listings owned by the given seller.
   *
   * Results are ordered by `createdAt` descending (most recent first).
   * Returns an empty array when the seller has no listings.
   *
   * @param sellerId  The seller's user ID to filter by.
   * @param status    Optional status filter. When provided, only listings in
   *                  that status are returned. When omitted, all statuses are
   *                  included.
   * @param limit     Optional upper bound on the number of records returned.
   *                  Phase 2 default: unlimited. Phase 3: replace with cursor
   *                  pagination when the seller listing count is expected to
   *                  grow large.
   *
   * @example
   * // All listings for a seller, any status:
   * const all = await repo.findBySellerId('usr_abc');
   *
   * // Only ACTIVE listings:
   * const active = await repo.findBySellerId('usr_abc', { status: ListingStatus.ACTIVE });
   */
  findBySellerId(
    sellerId: string,
    options?: { status?: ListingStatus; limit?: number },
  ): Promise<Listing[]>;

  /**
   * Check whether a listing exists without loading the full aggregate.
   * More efficient than `findById` when only a presence check is needed.
   *
   * @example
   * if (!(await repo.existsById(id))) throw new NotFoundException('Listing', id.value);
   */
  existsById(id: ListingId): Promise<boolean>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a Listing aggregate — handles both INSERT (new) and UPDATE (existing).
   *
   * Implementations MUST:
   *   1. Detect insert vs. update by checking `listing.version === 0`.
   *   2. For updates, include `AND version = :currentVersion` in the WHERE clause
   *      (or equivalent mechanism for the backing store).
   *   3. Increment the stored version on every successful save.
   *   4. Throw `ConcurrencyConflictException` when the version check fails.
   *
   * The application layer calls this method BEFORE dispatching domain events.
   * If save throws, no events must be dispatched.
   *
   * @throws ConcurrencyConflictException when a concurrent write is detected.
   * @throws DatabaseException            when the underlying store fails.
   *
   * @example
   * listing.publish(correlationId);
   * await repo.save(listing);                         // persist state change
   * await eventBus.publishAll(listing.pullDomainEvents()); // then dispatch events
   */
  save(listing: Listing): Promise<void>;

  /**
   * Targeted status update — patches only the `status` and `updatedAt` columns
   * without loading the full aggregate or firing domain events.
   *
   * ─── When to use ──────────────────────────────────────────────────────────
   *
   *   - Batch admin operations where event dispatch is handled separately.
   *   - Background expiry jobs that update status for many rows at once.
   *
   * ─── When NOT to use ──────────────────────────────────────────────────────
   *
   *   For any user-initiated action that must emit domain events, load the
   *   aggregate and call the appropriate domain method, then use `save()`.
   *
   * @param id      The listing to update.
   * @param status  The new status to set.
   *
   * @throws NotFoundException when no listing exists for the given ID.
   */
  updateStatus(id: ListingId, status: ListingStatus): Promise<void>;

  /**
   * Targeted quantity update — patches only the `quantity` and `updatedAt`
   * columns without loading the full aggregate or firing domain events.
   *
   * ─── When to use ──────────────────────────────────────────────────────────
   *
   *   - Inventory reconciliation jobs.
   *   - Admin stock corrections where event dispatch is handled separately.
   *
   * ─── When NOT to use ──────────────────────────────────────────────────────
   *
   *   For purchase-driven quantity decrements that must emit `ListingSoldOut`
   *   when stock hits zero, load the aggregate and call `decreaseQuantity()`,
   *   then use `save()`.
   *
   * @param id       The listing to update.
   * @param quantity The new quantity. Must be >= 0.
   *
   * @throws NotFoundException when no listing exists for the given ID.
   */
  updateQuantity(id: ListingId, quantity: number): Promise<void>;
}
