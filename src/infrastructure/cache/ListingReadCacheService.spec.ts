import { ListingReadCacheService }      from './ListingReadCacheService';
import { InMemoryReadCache }            from './InMemoryReadCache';
import { InMemoryListingRepository }    from '../../domains/listing/infrastructure/persistence/InMemoryListingRepository';
import { Listing }                      from '../../domains/listing/domain/entities/Listing.entity';
import { ListingReadModel }             from '../../domains/listing/application/dtos/ListingReadModel';
import { ProductType }                  from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }                from '../../domains/listing/domain/enums/ListingStatus.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR = 'test';

function makeActiveListing(): Listing {
  const listing = Listing.create({
    sellerId:      'usr_seller',
    gameCode:      'maplestory',
    productType:   ProductType.GAME_ITEM,
    title:         'Test Listing',
    price:         50_000,
    currency:      'KRW',
    quantity:      5,
    correlationId: CORR,
  });
  listing.publish(CORR);
  listing.pullDomainEvents();
  return listing;
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let cache:      InMemoryReadCache<ListingReadModel>;
let listingRepo: InMemoryListingRepository;
let service:    ListingReadCacheService;

beforeEach(() => {
  cache       = new InMemoryReadCache<ListingReadModel>(60_000); // 60s TTL
  listingRepo = new InMemoryListingRepository();
  service     = new ListingReadCacheService(cache, listingRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('ListingReadCacheService', () => {
  // ─── Read-through ─────────────────────────────────────────────────────

  describe('getById() — read-through', () => {
    it('returns listing from repo on cache miss', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      const result = await service.getById(listing.id.value);

      expect(result).toBeDefined();
      expect(result!.listingId).toBe(listing.id.value);
      expect(result!.title).toBe('Test Listing');
    });

    it('populates cache after repo load', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      await service.getById(listing.id.value);

      expect(await service.isCached(listing.id.value)).toBe(true);
    });

    it('returns cached value on subsequent calls (no repo hit)', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      // First call: cache miss → repo load.
      await service.getById(listing.id.value);

      // Clear repo to prove second call uses cache.
      listingRepo.clear();

      // Second call: cache hit.
      const result = await service.getById(listing.id.value);
      expect(result).toBeDefined();
      expect(result!.listingId).toBe(listing.id.value);
    });

    it('returns undefined for non-existent listing', async () => {
      const result = await service.getById('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(result).toBeUndefined();
    });

    it('returns ListingReadModel shape (not domain entity)', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      const result = await service.getById(listing.id.value);

      // Should have DTO fields, not entity internals.
      expect(result!.status).toBe(ListingStatus.ACTIVE);
      expect(result!.isPurchasable).toBe(true);
      expect(result!.isTerminal).toBe(false);
      expect((result as any)._status).toBeUndefined(); // no private fields
    });
  });

  // ─── getMany ──────────────────────────────────────────────────────────

  describe('getMany()', () => {
    it('returns a map of found listings', async () => {
      const l1 = makeActiveListing();
      const l2 = makeActiveListing();
      listingRepo.seed(l1);
      listingRepo.seed(l2);

      const result = await service.getMany([l1.id.value, l2.id.value]);

      expect(result.size).toBe(2);
      expect(result.get(l1.id.value)!.listingId).toBe(l1.id.value);
    });

    it('omits missing listings from result', async () => {
      const l1 = makeActiveListing();
      listingRepo.seed(l1);

      const result = await service.getMany([
        l1.id.value,
        'f47ac10b-58cc-4372-a567-0e02b2c3d479', // doesn't exist
      ]);

      expect(result.size).toBe(1);
    });
  });

  // ─── Invalidation ─────────────────────────────────────────────────────

  describe('invalidate()', () => {
    it('removes the listing from cache', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      await service.getById(listing.id.value); // populate cache
      expect(await service.isCached(listing.id.value)).toBe(true);

      await service.invalidate(listing.id.value);

      expect(await service.isCached(listing.id.value)).toBe(false);
    });

    it('next getById after invalidation hits the repo again', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);

      await service.getById(listing.id.value); // populate cache
      await service.invalidate(listing.id.value);

      // Modify the listing in the repo.
      const reloaded = (await listingRepo.findById(listing.id))!;
      reloaded.updatePrice(99_999, CORR);
      reloaded.pullDomainEvents();
      await listingRepo.save(reloaded);

      // Next read should get the updated price.
      const result = await service.getById(listing.id.value);
      expect(result!.price).toBe(99_999);
    });
  });

  describe('invalidateMany()', () => {
    it('removes multiple listings from cache', async () => {
      const l1 = makeActiveListing();
      const l2 = makeActiveListing();
      listingRepo.seed(l1);
      listingRepo.seed(l2);

      await service.getById(l1.id.value);
      await service.getById(l2.id.value);

      await service.invalidateMany([l1.id.value, l2.id.value]);

      expect(await service.isCached(l1.id.value)).toBe(false);
      expect(await service.isCached(l2.id.value)).toBe(false);
    });
  });

  describe('flush()', () => {
    it('clears the entire cache', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);
      await service.getById(listing.id.value);

      await service.flush();

      expect(cache.size).toBe(0);
    });
  });

  // ─── TTL expiry ───────────────────────────────────────────────────────

  describe('TTL expiry', () => {
    it('expired entries are not returned', async () => {
      // Create cache with 1ms TTL; service also uses 1ms TTL.
      const shortCache   = new InMemoryReadCache<ListingReadModel>(1);
      const shortService = new ListingReadCacheService(shortCache, listingRepo, undefined, 1);

      const listing = makeActiveListing();
      listingRepo.seed(listing);

      await shortService.getById(listing.id.value);

      // Wait for TTL to expire.
      await new Promise((r) => setTimeout(r, 15));

      expect(await shortService.isCached(listing.id.value)).toBe(false);
    });
  });

  // ─── Graceful degradation ─────────────────────────────────────────────

  describe('graceful degradation', () => {
    it('falls through to repo when cache.get throws', async () => {
      const brokenCache: any = {
        get:            async () => { throw new Error('Cache down'); },
        set:            async () => { throw new Error('Cache down'); },
        invalidate:     async () => {},
        invalidateMany: async () => {},
        clear:          async () => {},
        has:            async () => false,
      };
      const fallbackService = new ListingReadCacheService(brokenCache, listingRepo);

      const listing = makeActiveListing();
      listingRepo.seed(listing);

      // Should still return the listing (from repo, not cache).
      const result = await fallbackService.getById(listing.id.value);
      expect(result).toBeDefined();
      expect(result!.listingId).toBe(listing.id.value);
    });
  });

  // ─── isCached diagnostic ──────────────────────────────────────────────

  describe('isCached()', () => {
    it('returns false when not cached', async () => {
      expect(await service.isCached('nonexistent')).toBe(false);
    });

    it('returns true when cached', async () => {
      const listing = makeActiveListing();
      listingRepo.seed(listing);
      await service.getById(listing.id.value);

      expect(await service.isCached(listing.id.value)).toBe(true);
    });
  });
});
