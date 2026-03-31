/**
 * ListingQuantityPolicy — unit tests.
 *
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1.  Single purchase — happy path, correct quantity and status.
 *   2.  Sold-out transition — last unit purchased → SOLD_OUT, qty=0.
 *   3.  Not-found — NotFoundException when listing ID is unknown.
 *   4.  Non-ACTIVE listing — ListingNotActiveForPurchaseException for every
 *       non-ACTIVE status.
 *   5.  Insufficient quantity — InsufficientListingQuantityException.
 *   6.  Retry: one conflict then success — verifies retry mechanism.
 *   7.  Retry: two conflicts then success — verifies multi-cycle retry.
 *   8.  Retry exhausted — ConcurrencyConflictException(409) after MAX_RETRIES.
 *   9.  Concurrent purchases via Promise.all — both succeed; no overselling;
 *       correct final quantity.
 *   10. Sold-out under contention — first buyer gets last unit; second gets
 *       ListingNotActiveForPurchaseException on retry.
 *   11. Domain events — correct events raised on returned aggregate.
 *   12. Returned listing is persisted — version incremented in repository.
 *   13. Idempotency of re-check — listing status re-evaluated on retry.
 */
import { ListingQuantityPolicy }  from './ListingQuantityPolicy';
import { InMemoryListingRepository } from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                from '../../domain/entities/Listing.entity';
import { ListingId }              from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }          from '../../domain/enums/ListingStatus.enum';
import { ProductType }            from '../../domain/enums/ProductType.enum';
import { IListingRepository }     from '../../domain/repository/IListingRepository';
import {
  NotFoundException,
}                                 from '../../../../shared/domain/exceptions/ApplicationException';
import {
  ConcurrencyConflictException,
}                                 from '../../../../shared/domain/exceptions/DomainException';
import { ListingNotActiveForPurchaseException } from '../../domain/exceptions/ListingExceptions';
import { InsufficientListingQuantityException } from '../../domain/exceptions/ListingExceptions';

// ─── Test doubles ─────────────────────────────────────────────────────────────

/**
 * Wraps InMemoryListingRepository and injects a fixed number of
 * ConcurrencyConflictException throws before delegating to the real save().
 *
 * Simulates another writer having committed (version mismatch) on the first
 * N save attempts. On attempt N+1 the real save is called and succeeds,
 * because the listing was reloaded on each retry (so version matches stored).
 */
class ConflictInjectingRepo extends InMemoryListingRepository {
  private _saveCallCount = 0;

  constructor(private readonly _conflictsToInject: number) {
    super();
  }

  override async save(listing: Listing): Promise<void> {
    if (++this._saveCallCount <= this._conflictsToInject) {
      throw new ConcurrencyConflictException('Listing', listing.id.value);
    }
    return super.save(listing);
  }

  get saveCallCount(): number {
    return this._saveCallCount;
  }
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CORRELATION_ID = 'test-corr-id';

function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
  overrides: Partial<{
    quantity: number;
    sellerId: string;
  }> = {},
): Listing {
  const listing = Listing.reconstitute({
    id:          ListingId.generate().value,
    sellerId:    overrides.sellerId ?? 'usr_seller',
    gameCode:    'BDO',
    productType: ProductType.GAME_ITEM,
    title:       'Sharp Kzarka Longsword +15',
    price:       50_000,
    currency:    'KRW',
    quantity:    overrides.quantity ?? 5,
    status,
    version:     1,
    createdAt:   new Date('2024-01-01T00:00:00Z'),
    updatedAt:   new Date('2024-06-01T00:00:00Z'),
  });
  repo.seed(listing);
  return listing;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:   InMemoryListingRepository;
let policy: ListingQuantityPolicy;

beforeEach(() => {
  repo   = new InMemoryListingRepository();
  policy = new ListingQuantityPolicy(repo);
});

// ─── Not-found ────────────────────────────────────────────────────────────────

describe('not-found', () => {
  it('returns failure when listing ID does not exist', async () => {
    const result = await policy.decrementQuantity(ListingId.generate(), 1, CORRELATION_ID);
    expect(result.isFailure).toBe(true);
  });

  it('error is NotFoundException', async () => {
    const result = await policy.decrementQuantity(ListingId.generate(), 1, CORRELATION_ID);
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('NotFoundException has httpStatus 404', async () => {
    const result = await policy.decrementQuantity(ListingId.generate(), 1, CORRELATION_ID);
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });
});

// ─── Non-ACTIVE listing ───────────────────────────────────────────────────────

describe('non-ACTIVE listing', () => {
  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD_OUT,
    ListingStatus.SUSPENDED,
    ListingStatus.CLOSED,
  ])('returns failure for %s listing', async (status) => {
    const listing = seedListing(repo, status);
    const result  = await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.isFailure).toBe(true);
  });

  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD_OUT,
    ListingStatus.SUSPENDED,
    ListingStatus.CLOSED,
  ])('error is ListingNotActiveForPurchaseException for %s', async (status) => {
    const listing = seedListing(repo, status);
    const result  = await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });

  it('does not modify the listing in the repository', async () => {
    const listing    = seedListing(repo, ListingStatus.DRAFT);
    const snapBefore = repo._store.get(listing.id.value)!;
    await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    const snapAfter  = repo._store.get(listing.id.value)!;
    expect(snapAfter.version).toBe(snapBefore.version);
    expect(snapAfter.quantity).toBe(snapBefore.quantity);
  });
});

// ─── Insufficient quantity ────────────────────────────────────────────────────

describe('insufficient quantity', () => {
  it('returns failure when amount exceeds available stock', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 3 });
    const result  = await policy.decrementQuantity(listing.id, 5, CORRELATION_ID);
    expect(result.isFailure).toBe(true);
  });

  it('error is InsufficientListingQuantityException', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await policy.decrementQuantity(listing.id, 3, CORRELATION_ID);
    expect(result.error).toBeInstanceOf(InsufficientListingQuantityException);
  });

  it('does not change quantity in the repository on insufficient stock', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    await policy.decrementQuantity(listing.id, 5, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.quantity).toBe(2);
  });

  it('does not change version in the repository on insufficient stock', async () => {
    const listing       = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    const versionBefore = repo._store.get(listing.id.value)!.version;
    await policy.decrementQuantity(listing.id, 5, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.version).toBe(versionBefore);
  });
});

// ─── Happy path (single purchase, no contention) ─────────────────────────────

describe('single purchase — no contention', () => {
  it('returns success', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(result.isSuccess).toBe(true);
  });

  it('remaining quantity in repository is reduced by the purchased amount', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 8 });
    await policy.decrementQuantity(listing.id, 3, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.quantity).toBe(5);
  });

  it('listing remains ACTIVE when stock remains', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(result.value.status).toBe(ListingStatus.ACTIVE);
  });

  it('listing version is incremented after successful save', async () => {
    const listing       = seedListing(repo, ListingStatus.ACTIVE, { quantity: 5 });
    const versionBefore = repo._store.get(listing.id.value)!.version;
    await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.version).toBeGreaterThan(versionBefore);
  });

  it('returned listing quantity matches the stored quantity', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 10 });
    const result  = await policy.decrementQuantity(listing.id, 4, CORRELATION_ID);
    expect(result.value.quantity).toBe(repo._store.get(listing.id.value)!.quantity);
  });

  it('purchasing exactly 1 unit from a 1-unit listing succeeds', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });
    const result  = await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.isSuccess).toBe(true);
  });
});

// ─── Sold-out transition ──────────────────────────────────────────────────────

describe('sold-out transition (last unit purchased)', () => {
  it('listing transitions to SOLD_OUT when last unit is purchased', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 3 });
    const result  = await policy.decrementQuantity(listing.id, 3, CORRELATION_ID);
    expect(result.value.status).toBe(ListingStatus.SOLD_OUT);
  });

  it('remaining quantity is 0 after last unit purchase', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(result.value.quantity).toBe(0);
  });

  it('stored status in repository is SOLD_OUT after last unit', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });
    await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.SOLD_OUT);
  });

  it('stored quantity in repository is 0 after last unit', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });
    await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(repo._store.get(listing.id.value)!.quantity).toBe(0);
  });

  it('subsequent decrement on SOLD_OUT listing returns failure', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });
    await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    // Listing is now SOLD_OUT — a second call must fail.
    const result2 = await policy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result2.isFailure).toBe(true);
    expect(result2.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });
});

// ─── Retry: one conflict then success ─────────────────────────────────────────

describe('retry — one conflict then success', () => {
  let conflictRepo: ConflictInjectingRepo;
  let conflictPolicy: ListingQuantityPolicy;

  beforeEach(() => {
    conflictRepo   = new ConflictInjectingRepo(1); // throw on first save, succeed after
    conflictPolicy = new ListingQuantityPolicy(conflictRepo);
  });

  it('returns success after one conflict', async () => {
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await conflictPolicy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(result.isSuccess).toBe(true);
  });

  it('save was attempted exactly twice (1 conflict + 1 success)', async () => {
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    await conflictPolicy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(conflictRepo.saveCallCount).toBe(2);
  });

  it('correct quantity in repository after retried save', async () => {
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    await conflictPolicy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(conflictRepo._store.get(listing.id.value)!.quantity).toBe(3);
  });
});

// ─── Retry: two conflicts then success ────────────────────────────────────────

describe('retry — two conflicts then success', () => {
  it('returns success after two conflicts', async () => {
    const conflictRepo   = new ConflictInjectingRepo(2);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.isSuccess).toBe(true);
  });

  it('save was attempted exactly three times (2 conflicts + 1 success)', async () => {
    const conflictRepo   = new ConflictInjectingRepo(2);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(conflictRepo.saveCallCount).toBe(3);
  });
});

// ─── Retry exhausted (MAX_RETRIES conflicts) ──────────────────────────────────

describe('retry exhausted — MAX_RETRIES conflicts', () => {
  it('returns failure when all retries are exhausted', async () => {
    const conflictRepo   = new ConflictInjectingRepo(ListingQuantityPolicy.MAX_RETRIES);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.isFailure).toBe(true);
  });

  it('error is ConcurrencyConflictException when all retries exhausted', async () => {
    const conflictRepo   = new ConflictInjectingRepo(ListingQuantityPolicy.MAX_RETRIES);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(result.error).toBeInstanceOf(ConcurrencyConflictException);
  });

  it('ConcurrencyConflictException has httpStatus 409', async () => {
    const conflictRepo   = new ConflictInjectingRepo(ListingQuantityPolicy.MAX_RETRIES);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect((result.error as ConcurrencyConflictException).httpStatus).toBe(409);
  });

  it('listing quantity is unchanged in repository when all retries fail', async () => {
    const conflictRepo   = new ConflictInjectingRepo(ListingQuantityPolicy.MAX_RETRIES);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    // ConflictInjectingRepo throws without ever persisting — qty unchanged.
    expect(conflictRepo._store.get(listing.id.value)!.quantity).toBe(5);
  });

  it('attempted exactly MAX_RETRIES times', async () => {
    const conflictRepo   = new ConflictInjectingRepo(ListingQuantityPolicy.MAX_RETRIES);
    const conflictPolicy = new ListingQuantityPolicy(conflictRepo);
    const listing = seedListing(conflictRepo, ListingStatus.ACTIVE, { quantity: 5 });
    await conflictPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);
    expect(conflictRepo.saveCallCount).toBe(ListingQuantityPolicy.MAX_RETRIES);
  });
});

// ─── Concurrent purchases (Promise.all) ──────────────────────────────────────

describe('concurrent purchase attempts via Promise.all', () => {
  it('both succeed when stock is sufficient for both', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 10 });
    const policyA = new ListingQuantityPolicy(repo);
    const policyB = new ListingQuantityPolicy(repo);

    const [resultA, resultB] = await Promise.all([
      policyA.decrementQuantity(listing.id, 3, 'corr-A'),
      policyB.decrementQuantity(listing.id, 3, 'corr-B'),
    ]);

    expect(resultA.isSuccess).toBe(true);
    expect(resultB.isSuccess).toBe(true);
  });

  it('final quantity equals starting quantity minus both purchases', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 10 });
    const policyA = new ListingQuantityPolicy(repo);
    const policyB = new ListingQuantityPolicy(repo);

    await Promise.all([
      policyA.decrementQuantity(listing.id, 3, 'corr-A'),
      policyB.decrementQuantity(listing.id, 3, 'corr-B'),
    ]);

    // Both decrements committed atomically — no oversell.
    expect(repo._store.get(listing.id.value)!.quantity).toBe(4);
  });

  it('three concurrent buyers all succeed when stock covers all three', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 9 });

    const [r1, r2, r3] = await Promise.all([
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 2, 'corr-1'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 2, 'corr-2'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 2, 'corr-3'),
    ]);

    expect(r1.isSuccess).toBe(true);
    expect(r2.isSuccess).toBe(true);
    expect(r3.isSuccess).toBe(true);
    expect(repo._store.get(listing.id.value)!.quantity).toBe(3);
  });

  it('final version in repository reflects all committed writes', async () => {
    const listing     = seedListing(repo, ListingStatus.ACTIVE, { quantity: 10 });
    const versionSeed = repo._store.get(listing.id.value)!.version; // 1

    await Promise.all([
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-A'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-B'),
    ]);

    // Two successful saves → version incremented twice from the seeded version.
    expect(repo._store.get(listing.id.value)!.version).toBe(versionSeed + 2);
  });
});

// ─── Sold-out under contention ────────────────────────────────────────────────

describe('sold-out under contention — first buyer gets last unit', () => {
  it('exactly one buyer succeeds when two race for the last unit', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });
    const policyA = new ListingQuantityPolicy(repo);
    const policyB = new ListingQuantityPolicy(repo);

    const [resultA, resultB] = await Promise.all([
      policyA.decrementQuantity(listing.id, 1, 'corr-A'),
      policyB.decrementQuantity(listing.id, 1, 'corr-B'),
    ]);

    const successes = [resultA, resultB].filter((r) => r.isSuccess).length;
    const failures  = [resultA, resultB].filter((r) => r.isFailure).length;
    expect(successes).toBe(1);
    expect(failures).toBe(1);
  });

  it('the failing buyer receives ListingNotActiveForPurchaseException after retry', async () => {
    // With qty=1: first writer succeeds (SOLD_OUT), second retries and sees SOLD_OUT.
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });

    const [resultA, resultB] = await Promise.all([
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-A'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-B'),
    ]);

    const failedResult = [resultA, resultB].find((r) => r.isFailure)!;
    expect(failedResult.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });

  it('final stored quantity is 0 — no oversell', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });

    await Promise.all([
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-A'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-B'),
    ]);

    expect(repo._store.get(listing.id.value)!.quantity).toBe(0);
  });

  it('final stored status is SOLD_OUT — exactly one purchase committed', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 1 });

    await Promise.all([
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-A'),
      new ListingQuantityPolicy(repo).decrementQuantity(listing.id, 1, 'corr-B'),
    ]);

    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.SOLD_OUT);
  });
});

// ─── Domain events ────────────────────────────────────────────────────────────

describe('domain events on returned aggregate', () => {
  it('sold-out transition raises a ListingSoldOut domain event on the returned listing', async () => {
    // decreaseQuantity() only emits an event when quantity reaches zero (SOLD_OUT).
    // A partial decrement (qty remaining > 0) does not emit a quantity event.
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    // The SOLD_OUT transition emits exactly 1 event (ListingSoldOut).
    expect(result.value.peekDomainEvents().length).toBeGreaterThanOrEqual(1);
  });

  it('returned listing has no events after pullDomainEvents() drains them', async () => {
    // Decrement to 0 to produce a ListingSoldOut event, then drain.
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    result.value.pullDomainEvents(); // drain
    expect(result.value.peekDomainEvents()).toHaveLength(0);
  });

  it('partial decrement (qty remaining > 0) raises no domain event', async () => {
    // decreaseQuantity() only emits ListingSoldOut when qty reaches 0.
    // No event is emitted for a non-exhausting decrement.
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    expect(result.value.peekDomainEvents()).toHaveLength(0);
  });

  it('reloaded listing from repo has no domain events (events belong to in-memory object)', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 5 });
    await policy.decrementQuantity(listing.id, 2, CORRELATION_ID);
    const reloaded = await repo.findById(listing.id);
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Status re-validation on retry ───────────────────────────────────────────

describe('status re-validated on each retry attempt', () => {
  it('returns ListingNotActiveForPurchaseException if listing becomes SOLD_OUT between load and save', async () => {
    // Arrange: inject a repo that, on conflict, changes the listing status to SOLD_OUT.
    class StatusChangingRepo extends InMemoryListingRepository {
      private _saved = false;

      override async save(listing: Listing): Promise<void> {
        if (!this._saved) {
          this._saved = true;
          // Simulate another writer selling the last unit (status → SOLD_OUT).
          const existing = this._store.get(listing.id.value)!;
          this._store.set(listing.id.value, {
            ...existing,
            status:   ListingStatus.SOLD_OUT,
            quantity: 0,
            version:  existing.version + 1,
          });
          throw new ConcurrencyConflictException('Listing', listing.id.value);
        }
        return super.save(listing);
      }
    }

    const statusChangingRepo = new StatusChangingRepo();
    const statusPolicy       = new ListingQuantityPolicy(statusChangingRepo);
    const listing            = seedListing(statusChangingRepo, ListingStatus.ACTIVE, { quantity: 1 });

    const result = await statusPolicy.decrementQuantity(listing.id, 1, CORRELATION_ID);

    // After the conflict, the listing is SOLD_OUT — retry sees it and returns error.
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });
});
