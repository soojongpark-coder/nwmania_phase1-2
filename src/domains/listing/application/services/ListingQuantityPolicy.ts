import { Result }             from '../../../../shared/domain/result/Result';
import { DomainException, ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';
import { NotFoundException }  from '../../../../shared/domain/exceptions/ApplicationException';
import { Listing }            from '../../domain/entities/Listing.entity';
import { ListingId }          from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }      from '../../domain/enums/ListingStatus.enum';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { ListingNotActiveForPurchaseException } from '../../domain/exceptions/ListingExceptions';

/**
 * ListingQuantityPolicy — application-layer policy service for safe, atomic
 * listing quantity decrements under concurrent purchase load.
 *
 * ─── Problem it solves ────────────────────────────────────────────────────────
 *
 *   Without this service, the naive load → mutate → save cycle is vulnerable to
 *   a classic optimistic-concurrency race:
 *
 *     Request A: load (qty=5, v=1) → decreaseQuantity(3) → save → v=2  ✓
 *     Request B: load (qty=5, v=1) → decreaseQuantity(3) → save → CONFLICT ✗
 *
 *   Without retry logic, request B surfaces a `ConcurrencyConflictException`
 *   as a 409 to the buyer — a poor user experience for a transient contention.
 *   With this policy, request B reloads (qty=2, v=2) and retries; if sufficient
 *   stock remains the purchase succeeds.  If not, the correct domain error
 *   (InsufficientListingQuantityException) is returned cleanly.
 *
 * ─── Atomicity contract ───────────────────────────────────────────────────────
 *
 *   Atomicity is enforced in two layers:
 *
 *   1. DB-level (production):
 *      `IListingRepository.save()` maps to:
 *        `UPDATE listings SET quantity=?, status=?, version=version+1
 *         WHERE id=? AND version=?`
 *      The `AND version=?` predicate makes the write atomic — zero rows affected
 *      means a concurrent writer committed first.
 *
 *   2. Application-level (this policy):
 *      On `ConcurrencyConflictException`, reload the aggregate and retry.
 *      After `MAX_RETRIES` exhausted attempts, surface a 409 to the caller.
 *
 * ─── Design decisions ─────────────────────────────────────────────────────────
 *
 *   - Every attempt starts with a fresh `findById` load. This ensures the
 *     policy always works from the committed state, not a stale snapshot.
 *
 *   - Domain validation (ACTIVE status, sufficient quantity) is re-evaluated on
 *     every attempt. A listing that was ACTIVE at pre-check time could be
 *     SOLD_OUT by the time the decrement runs; the policy catches this.
 *
 *   - The returned `Listing` aggregate is already persisted. Domain events
 *     raised by `decreaseQuantity()` (and any SOLD_OUT transition) are pending
 *     on the returned aggregate. The caller is responsible for pulling them
 *     with `listing.pullDomainEvents()` after all related saves are complete.
 *
 *   - Overselling is impossible: `decreaseQuantity()` enforces the invariant at
 *     domain level; the optimistic-lock enforces it at persistence level.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)                    — listing vanished between calls.
 *   ListingNotActiveForPurchaseException (422)  — listing is no longer ACTIVE.
 *   InsufficientListingQuantityException (422)  — stock exhausted between checks.
 *   DomainInvariantException (422)             — amount is not a positive integer.
 *   ConcurrencyConflictException (409)         — MAX_RETRIES exhausted; the
 *                                               listing is under severe contention.
 *   DatabaseException (500)                    — repository failure (bubbles).
 *
 * @example
 * const policy = new ListingQuantityPolicy(listingRepo);
 *
 * const result = await policy.decrementQuantity(listingId, 2, correlationId);
 * if (result.isFailure) return Result.fail(result.error);
 *
 * const listing = result.value; // already saved; may be SOLD_OUT
 * const events  = listing.pullDomainEvents(); // collect after all saves
 */
export class ListingQuantityPolicy {
  /**
   * Maximum number of reload-and-retry cycles on `ConcurrencyConflictException`.
   *
   * 3 retries covers the P99 contention on a listing with moderate concurrency
   * (< 10 concurrent buyers). For flash-sale scenarios (high concurrency), a
   * dedicated queue-based approach (Phase 4) would replace this policy.
   */
  static readonly MAX_RETRIES = 3;

  constructor(private readonly _listingRepo: IListingRepository) {}

  /**
   * Atomically decrement the quantity of a listing by `amount`.
   *
   * ─── Algorithm ────────────────────────────────────────────────────────────
   *
   *   for attempt in 1..MAX_RETRIES:
   *     1. Load listing (fresh on every attempt).
   *     2. Validate ACTIVE status.
   *     3. Call listing.decreaseQuantity(amount, correlationId).
   *        → Auto-transitions to SOLD_OUT when quantity reaches zero.
   *     4. Persist via save() (optimistic version lock).
   *        → On ConcurrencyConflictException: loop (retry with fresh load).
   *        → On success: return Result.ok(listing).
   *   return Result.fail(ConcurrencyConflictException)   // MAX_RETRIES exhausted
   *
   * @param listingId     Typed listing identifier.
   * @param amount        Number of units to decrement. Must be a positive integer.
   * @param correlationId Correlation ID for domain event tracing.
   *
   * @returns Result.ok(listing) — the updated, persisted aggregate.
   *          Result.fail(error) — see "Error surface" above.
   */
  async decrementQuantity(
    listingId:     ListingId,
    amount:        number,
    correlationId: string,
  ): Promise<Result<Listing>> {
    let attempt = 0;

    while (attempt < ListingQuantityPolicy.MAX_RETRIES) {
      attempt++;

      // ── Load (fresh on every attempt) ──────────────────────────────────────
      //
      // Reloading on every cycle — including the first — means the policy never
      // operates on a stale snapshot passed in from outside, and retries always
      // start from the committed DB state.
      const listing = await this._listingRepo.findById(listingId);

      if (!listing) {
        return Result.fail(new NotFoundException('Listing', listingId.value));
      }

      // ── Guard: listing must still be ACTIVE ────────────────────────────────
      //
      // A concurrent writer may have closed or sold out the listing since the
      // use-case pre-check. Re-validate on every attempt.
      if (listing.status !== ListingStatus.ACTIVE) {
        return Result.fail(
          new ListingNotActiveForPurchaseException(listing.id.value, listing.status),
        );
      }

      // ── Apply domain rule ──────────────────────────────────────────────────
      //
      // decreaseQuantity() enforces:
      //   - status === ACTIVE       (defence-in-depth)
      //   - amount ≤ quantity       (InsufficientListingQuantityException)
      //   - amount is positive int  (DomainInvariantException)
      // Auto-transitions → SOLD_OUT when quantity reaches zero.
      try {
        listing.decreaseQuantity(amount, correlationId);
      } catch (err) {
        // Domain rule violation — deterministic; no point retrying.
        if (err instanceof DomainException) return Result.fail(err);
        throw err;
      }

      // ── Persist with optimistic lock ───────────────────────────────────────
      //
      // save() enforces: UPDATE … WHERE id=? AND version=?
      // Zero rows → ConcurrencyConflictException → reload and retry.
      try {
        await this._listingRepo.save(listing);
        return Result.ok(listing);
      } catch (err) {
        if (err instanceof ConcurrencyConflictException) {
          // Another writer committed — discard this attempt, reload, retry.
          continue;
        }
        throw err; // Infrastructure failure — bubble to global handler.
      }
    }

    // ── All retries exhausted ─────────────────────────────────────────────────
    //
    // This listing is under severe concurrency contention. Surface a 409 so the
    // caller (and ultimately the buyer) can retry the request.
    return Result.fail(new ConcurrencyConflictException('Listing', listingId.value));
  }
}
