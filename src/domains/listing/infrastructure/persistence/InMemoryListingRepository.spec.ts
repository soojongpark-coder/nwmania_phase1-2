/**
 * InMemoryListingRepository — unit tests.
 *
 * Verifies:
 *   1. save() / findById() round-trip (insert + update paths).
 *   2. Optimistic concurrency enforcement.
 *   3. findBySellerId() — plain and filtered by status, ordered by createdAt desc.
 *   4. existsById() — presence check without loading the aggregate.
 *   5. updateStatus() — targeted status patch, no domain events, no version bump.
 *   6. updateQuantity() — targeted quantity patch, same guarantees.
 *   7. Deep-clone isolation — mutating a loaded entity does not affect the store.
 *   8. Test helpers: seed(), clear(), size.
 *
 * Zero external dependencies — no DB, no HTTP, no event bus.
 */
import { InMemoryListingRepository } from './InMemoryListingRepository';
import { Listing }                    from '../../domain/entities/Listing.entity';
import { ListingId }                  from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }              from '../../domain/enums/ListingStatus.enum';
import { ProductType }                from '../../domain/enums/ProductType.enum';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CID = 'test-correlation-id';

/** Returns a valid CreateListingProps bag, with optional overrides. */
function makeProps(overrides: Partial<Parameters<typeof Listing.create>[0]> = {}) {
  return {
    sellerId:      'usr_seller',
    gameCode:      'BDO',
    productType:   ProductType.GAME_ITEM,
    title:         'Sharp Longsword +15',
    price:         50_000,
    currency:      'KRW',
    quantity:      5,
    correlationId: CID,
    ...overrides,
  };
}

/** Create a fresh DRAFT listing. */
function makeListing(overrides: Partial<Parameters<typeof Listing.create>[0]> = {}): Listing {
  return Listing.create(makeProps(overrides));
}

/** Create a listing, save it, then load it back (version 1, DRAFT). */
async function makePersistedListing(
  repo: InMemoryListingRepository,
  overrides: Partial<Parameters<typeof Listing.create>[0]> = {},
): Promise<Listing> {
  const listing = makeListing(overrides);
  await repo.save(listing);
  return (await repo.findById(listing.id))!;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryListingRepository;

beforeEach(() => {
  repo = new InMemoryListingRepository();
});

// ─── save() + findById() ──────────────────────────────────────────────────────

describe('save() and findById()', () => {
  it('persists a new listing and retrieves it by ID', async () => {
    const listing = makeListing();
    await repo.save(listing);

    const loaded = await repo.findById(listing.id);
    expect(loaded).toBeDefined();
    expect(loaded!.id.value).toBe(listing.id.value);
    expect(loaded!.status).toBe(ListingStatus.DRAFT);
    expect(loaded!.sellerId).toBe('usr_seller');
    expect(loaded!.title).toBe('Sharp Longsword +15');
    expect(loaded!.price).toBe(50_000);
    expect(loaded!.quantity).toBe(5);
  });

  it('returns undefined for an unknown ID', async () => {
    const result = await repo.findById(ListingId.generate());
    expect(result).toBeUndefined();
  });

  it('increments version from 0 to 1 on first save', async () => {
    const listing = makeListing();
    expect(listing.version).toBe(0);

    await repo.save(listing);

    const loaded = await repo.findById(listing.id);
    expect(loaded!.version).toBe(1);
  });

  it('increments version on each subsequent save', async () => {
    const listing = await makePersistedListing(repo); // version 1, DRAFT
    listing.publish(CID);
    await repo.save(listing); // version 1 → stored 2

    const v2 = await repo.findById(listing.id);
    expect(v2!.version).toBe(2);
    expect(v2!.status).toBe(ListingStatus.ACTIVE);
  });

  it('persists status transitions correctly', async () => {
    const listing = await makePersistedListing(repo); // DRAFT, version 1
    listing.publish(CID);
    await repo.save(listing);

    const updated = await repo.findById(listing.id);
    expect(updated!.status).toBe(ListingStatus.ACTIVE);
  });

  it('persists quantity changes correctly', async () => {
    const listing = await makePersistedListing(repo); // quantity 5, version 1
    listing.publish(CID);
    listing.decreaseQuantity(3, CID); // quantity → 2, still ACTIVE
    await repo.save(listing);

    const updated = await repo.findById(listing.id);
    expect(updated!.quantity).toBe(2);
    expect(updated!.status).toBe(ListingStatus.ACTIVE);
  });
});

// ─── Optimistic concurrency ───────────────────────────────────────────────────

describe('Optimistic concurrency', () => {
  it('throws ConcurrencyConflictException when versions conflict', async () => {
    const listing = makeListing();
    await repo.save(listing); // stored version = 1, entity still at version 0

    // The entity still has version 0. Stored version is now 1.
    // Saving the same (unmodified) entity means version 0 ≠ stored 1 → conflict.
    await expect(repo.save(listing)).rejects.toThrow(ConcurrencyConflictException);
  });

  it('allows sequential saves when loading between operations', async () => {
    const listing = await makePersistedListing(repo); // version 1

    listing.publish(CID);
    await repo.save(listing); // version 1 ≡ stored 1 → OK, stored becomes 2

    const v2 = await repo.findById(listing.id); // version 2
    v2!.suspend('risk flag', CID);
    await expect(repo.save(v2!)).resolves.not.toThrow();
  });

  it('rejects stale writes from a concurrently loaded aggregate', async () => {
    const listing = await makePersistedListing(repo); // version 1

    // Two concurrent "readers" both load version 1.
    const reqA = await repo.findById(listing.id); // version 1
    const reqB = await repo.findById(listing.id); // version 1

    // Request A saves first.
    reqA!.publish(CID);
    await repo.save(reqA!); // stored becomes version 2

    // Request B tries to save with stale version 1 → conflict.
    reqB!.publish(CID);
    await expect(repo.save(reqB!)).rejects.toThrow(ConcurrencyConflictException);
  });
});

// ─── findBySellerId() ─────────────────────────────────────────────────────────

describe('findBySellerId()', () => {
  it('returns all listings for a seller regardless of status', async () => {
    await makePersistedListing(repo, { sellerId: 'usr_A' });
    await makePersistedListing(repo, { sellerId: 'usr_A' });
    await makePersistedListing(repo, { sellerId: 'usr_B' }); // different seller

    const result = await repo.findBySellerId('usr_A');
    expect(result).toHaveLength(2);
    result.forEach((l) => expect(l.sellerId).toBe('usr_A'));
  });

  it('returns empty array when the seller has no listings', async () => {
    const result = await repo.findBySellerId('usr_nobody');
    expect(result).toEqual([]);
  });

  it('filters by status when the status option is provided', async () => {
    // One DRAFT listing (default after create).
    const draft = await makePersistedListing(repo, { sellerId: 'usr_A' });

    // One ACTIVE listing.
    const active = await makePersistedListing(repo, { sellerId: 'usr_A' });
    active.publish(CID);
    await repo.save(active);

    const activeOnly = await repo.findBySellerId('usr_A', { status: ListingStatus.ACTIVE });
    expect(activeOnly).toHaveLength(1);
    expect(activeOnly[0].id.value).toBe(active.id.value);

    const draftOnly = await repo.findBySellerId('usr_A', { status: ListingStatus.DRAFT });
    expect(draftOnly).toHaveLength(1);
    expect(draftOnly[0].id.value).toBe(draft.id.value);
  });

  it('respects the limit option', async () => {
    for (let i = 0; i < 5; i++) {
      await makePersistedListing(repo, { sellerId: 'usr_A', title: `Item ${i}` });
    }
    const result = await repo.findBySellerId('usr_A', { limit: 3 });
    expect(result).toHaveLength(3);
  });

  it('orders results by createdAt descending (most recent first)', async () => {
    // Seed two listings with explicit timestamps to avoid clock ties.
    const older = Listing.reconstitute({
      id:          ListingId.generate().value,
      sellerId:    'usr_A',
      gameCode:    'BDO',
      productType: ProductType.GAME_ITEM,
      title:       'Older Listing',
      price:       1000,
      currency:    'KRW',
      quantity:    1,
      status:      ListingStatus.DRAFT,
      version:     1,
      createdAt:   new Date('2024-01-01T00:00:00Z'),
      updatedAt:   new Date('2024-01-01T00:00:00Z'),
    });
    const newer = Listing.reconstitute({
      id:          ListingId.generate().value,
      sellerId:    'usr_A',
      gameCode:    'BDO',
      productType: ProductType.GAME_ITEM,
      title:       'Newer Listing',
      price:       2000,
      currency:    'KRW',
      quantity:    1,
      status:      ListingStatus.DRAFT,
      version:     1,
      createdAt:   new Date('2024-06-01T00:00:00Z'),
      updatedAt:   new Date('2024-06-01T00:00:00Z'),
    });

    repo.seed(older);
    repo.seed(newer);

    const result = await repo.findBySellerId('usr_A');
    expect(result[0].title).toBe('Newer Listing');
    expect(result[1].title).toBe('Older Listing');
  });
});

// ─── existsById() ─────────────────────────────────────────────────────────────

describe('existsById()', () => {
  it('returns true for a saved listing', async () => {
    const listing = makeListing();
    await repo.save(listing);
    expect(await repo.existsById(listing.id)).toBe(true);
  });

  it('returns false for an unknown ID', async () => {
    expect(await repo.existsById(ListingId.generate())).toBe(false);
  });

  it('returns false after the store is cleared', async () => {
    const listing = makeListing();
    await repo.save(listing);
    repo.clear();
    expect(await repo.existsById(listing.id)).toBe(false);
  });
});

// ─── updateStatus() ───────────────────────────────────────────────────────────

describe('updateStatus()', () => {
  it('patches only the status field without changing the version', async () => {
    const listing = await makePersistedListing(repo); // DRAFT, version 1

    await repo.updateStatus(listing.id, ListingStatus.ACTIVE);

    const snap = repo._store.get(listing.id.value)!;
    expect(snap.status).toBe(ListingStatus.ACTIVE);
    expect(snap.version).toBe(1); // version must NOT have changed
  });

  it('does not affect other fields', async () => {
    const listing = await makePersistedListing(repo);
    const snapBefore = repo._store.get(listing.id.value)!;

    await repo.updateStatus(listing.id, ListingStatus.SUSPENDED);

    const snapAfter = repo._store.get(listing.id.value)!;
    expect(snapAfter.title).toBe(snapBefore.title);
    expect(snapAfter.price).toBe(snapBefore.price);
    expect(snapAfter.quantity).toBe(snapBefore.quantity);
    expect(snapAfter.sellerId).toBe(snapBefore.sellerId);
  });

  it('updates updatedAt to reflect the patch time', async () => {
    const listing = await makePersistedListing(repo);
    const snapBefore = repo._store.get(listing.id.value)!;

    // Wait a tick to guarantee a different timestamp.
    await new Promise((r) => setTimeout(r, 2));
    await repo.updateStatus(listing.id, ListingStatus.ACTIVE);

    const snapAfter = repo._store.get(listing.id.value)!;
    expect(snapAfter.updatedAt.getTime()).toBeGreaterThan(snapBefore.updatedAt.getTime());
  });

  it('silently no-ops when the listing does not exist', async () => {
    await expect(
      repo.updateStatus(ListingId.generate(), ListingStatus.ACTIVE),
    ).resolves.not.toThrow();
  });

  it('the next full save() after updateStatus still enforces concurrency on version', async () => {
    const listing = await makePersistedListing(repo); // entity version 1, stored version 1

    // Targeted update does NOT change stored version.
    await repo.updateStatus(listing.id, ListingStatus.ACTIVE);

    // The in-memory entity still has version 1, matching the stored version 1.
    // A full save must still succeed (no conflict).
    listing.publish(CID);
    await expect(repo.save(listing)).resolves.not.toThrow();
  });
});

// ─── updateQuantity() ─────────────────────────────────────────────────────────

describe('updateQuantity()', () => {
  it('patches only the quantity field without changing the version', async () => {
    const listing = await makePersistedListing(repo); // quantity 5, version 1

    await repo.updateQuantity(listing.id, 10);

    const snap = repo._store.get(listing.id.value)!;
    expect(snap.quantity).toBe(10);
    expect(snap.version).toBe(1); // version must NOT have changed
  });

  it('accepts a quantity of zero', async () => {
    const listing = await makePersistedListing(repo);

    await repo.updateQuantity(listing.id, 0);

    const snap = repo._store.get(listing.id.value)!;
    expect(snap.quantity).toBe(0);
  });

  it('does not affect other fields', async () => {
    const listing = await makePersistedListing(repo);
    const snapBefore = repo._store.get(listing.id.value)!;

    await repo.updateQuantity(listing.id, 99);

    const snapAfter = repo._store.get(listing.id.value)!;
    expect(snapAfter.title).toBe(snapBefore.title);
    expect(snapAfter.status).toBe(snapBefore.status);
    expect(snapAfter.price).toBe(snapBefore.price);
    expect(snapAfter.sellerId).toBe(snapBefore.sellerId);
  });

  it('updates updatedAt to reflect the patch time', async () => {
    const listing = await makePersistedListing(repo);
    const snapBefore = repo._store.get(listing.id.value)!;

    await new Promise((r) => setTimeout(r, 2));
    await repo.updateQuantity(listing.id, 20);

    const snapAfter = repo._store.get(listing.id.value)!;
    expect(snapAfter.updatedAt.getTime()).toBeGreaterThan(snapBefore.updatedAt.getTime());
  });

  it('silently no-ops when the listing does not exist', async () => {
    await expect(
      repo.updateQuantity(ListingId.generate(), 5),
    ).resolves.not.toThrow();
  });
});

// ─── Deep-clone isolation ─────────────────────────────────────────────────────

describe('Deep-clone isolation', () => {
  it('does not reflect mutations to a loaded entity in the store', async () => {
    const listing = await makePersistedListing(repo); // DRAFT

    // Mutate the loaded entity without saving.
    listing.publish(CID);

    // The store must still have the original DRAFT state.
    const reloaded = await repo.findById(listing.id);
    expect(reloaded!.status).toBe(ListingStatus.DRAFT);
  });

  it('does not let two loaded entities share the same Date references', async () => {
    const listing = await makePersistedListing(repo);

    const a = await repo.findById(listing.id);
    const b = await repo.findById(listing.id);

    // Different object references — same values.
    expect(a!.createdAt).not.toBe(b!.createdAt);
    expect(a!.createdAt.getTime()).toBe(b!.createdAt.getTime());
    expect(a!.updatedAt).not.toBe(b!.updatedAt);
    expect(a!.updatedAt.getTime()).toBe(b!.updatedAt.getTime());
  });

  it('does not let saving an entity mutate a previously loaded snapshot', async () => {
    const v1 = await makePersistedListing(repo); // DRAFT, version 1

    // Load it again so we can compare later.
    const snapshotBefore = { ...repo._store.get(v1.id.value)! };

    v1.publish(CID);
    await repo.save(v1); // stored version becomes 2, status becomes ACTIVE

    // The reference we captured before save should be unaffected.
    expect(snapshotBefore.status).toBe(ListingStatus.DRAFT);
    expect(snapshotBefore.version).toBe(1);
  });
});

// ─── Test helpers: seed() / clear() / size ────────────────────────────────────

describe('Test helpers', () => {
  it('seed() inserts a listing bypassing save() version logic', async () => {
    const listing = Listing.reconstitute({
      id:          ListingId.generate().value,
      sellerId:    'usr_seller',
      gameCode:    'BDO',
      productType: ProductType.GAME_ITEM,
      title:       'Pre-seeded Item',
      price:       99_000,
      currency:    'KRW',
      quantity:    3,
      status:      ListingStatus.ACTIVE,
      version:     7,
      createdAt:   new Date(),
      updatedAt:   new Date(),
    });

    repo.seed(listing);

    const loaded = await repo.findById(listing.id);
    expect(loaded!.status).toBe(ListingStatus.ACTIVE);
    expect(loaded!.version).toBe(7);
  });

  it('seed() sets version to at least 1 for version-0 entities', async () => {
    const listing = makeListing(); // version 0
    repo.seed(listing);
    const loaded = await repo.findById(listing.id);
    expect(loaded!.version).toBeGreaterThanOrEqual(1);
  });

  it('size reflects the number of stored listings', async () => {
    expect(repo.size).toBe(0);
    await repo.save(makeListing({ title: 'A' }));
    expect(repo.size).toBe(1);
    await repo.save(makeListing({ title: 'B' }));
    expect(repo.size).toBe(2);
  });

  it('clear() empties the store', async () => {
    await repo.save(makeListing());
    repo.clear();
    expect(repo.size).toBe(0);
  });

  it('size counts seeded entries', async () => {
    repo.seed(makeListing({ title: 'Seeded A' }));
    repo.seed(makeListing({ title: 'Seeded B' }));
    expect(repo.size).toBe(2);
  });
});
