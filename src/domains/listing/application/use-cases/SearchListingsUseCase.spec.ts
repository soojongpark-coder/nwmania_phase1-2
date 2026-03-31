/**
 * SearchListingsUseCase — unit tests (Phase 2 behaviour).
 *
 * No DB, no HTTP, no event bus. Pure application + domain logic.
 *
 * Covers Phase 2 contract:
 *   1.  No-filter request → empty list, isPartialResult=true.
 *   2.  sellerId-only → delegates to repo, isPartialResult=false.
 *   3.  sellerId + status → repo filter applied, isPartialResult=false.
 *   4.  sellerId + limit → result capped, isPartialResult=false.
 *   5.  sellerId + Phase-3 filters → in-memory post-filter applied,
 *       isPartialResult=true (flag always set when Phase-3 filters present).
 *   6.  Phase-3-only filter (no sellerId) → empty list, isPartialResult=true.
 *   7.  Response shape — listings, total, isPartialResult fields present and typed.
 *   8.  Read model shape — same contract as other read use cases.
 *   9.  No side effects — repository state unchanged.
 *  10.  Schema validation — SearchListingsRequestSchema rejects malformed input.
 */
import { SearchListingsUseCase }         from './SearchListingsUseCase';
import { SearchListingsRequestSchema }   from '../dtos/SearchListingsRequest.dto';
import { InMemoryListingRepository }     from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                       from '../../domain/entities/Listing.entity';
import { ListingId }                     from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }                 from '../../domain/enums/ListingStatus.enum';
import { ProductType }                   from '../../domain/enums/ProductType.enum';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

let _seedTime = new Date('2024-01-01T00:00:00Z').getTime();

function seedListing(
  repo: InMemoryListingRepository,
  overrides: Partial<{
    sellerId: string;
    status: ListingStatus;
    gameCode: string;
    productType: ProductType;
    price: number;
    quantity: number;
    title: string;
  }> = {},
): Listing {
  const createdAt = new Date(_seedTime);
  _seedTime += 1_000;

  const listing = Listing.reconstitute({
    id:          ListingId.generate().value,
    sellerId:    overrides.sellerId    ?? 'usr_seller',
    gameCode:    overrides.gameCode    ?? 'BDO',
    productType: overrides.productType ?? ProductType.GAME_ITEM,
    title:       overrides.title       ?? 'Sharp Kzarka Longsword +15',
    price:       overrides.price       ?? 50_000,
    currency:    'KRW',
    quantity:    overrides.quantity    ?? 3,
    status:      overrides.status      ?? ListingStatus.ACTIVE,
    version:     1,
    createdAt,
    updatedAt:   new Date(createdAt.getTime()),
  });
  repo.seed(listing);
  return listing;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: SearchListingsUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new SearchListingsUseCase(repo);
  _seedTime = new Date('2024-01-01T00:00:00Z').getTime();
});

// ─── No-filter request ────────────────────────────────────────────────────────

describe('no-filter request (no sellerId)', () => {
  it('returns success even when no filters are provided', async () => {
    const result = await useCase.execute({});
    expect(result.isSuccess).toBe(true);
  });

  it('returns an empty listings array when no filters are provided', async () => {
    seedListing(repo);
    const result = await useCase.execute({});
    expect(result.value.listings).toHaveLength(0);
  });

  it('returns total=0 when no filters are provided', async () => {
    seedListing(repo);
    const result = await useCase.execute({});
    expect(result.value.total).toBe(0);
  });

  it('sets isPartialResult=true when no filters are provided', async () => {
    const result = await useCase.execute({});
    expect(result.value.isPartialResult).toBe(true);
  });

  it('sets isPartialResult=true when only limit is provided (no sellerId)', async () => {
    const result = await useCase.execute({ limit: 10 });
    expect(result.value.isPartialResult).toBe(true);
  });
});

// ─── sellerId filter (Phase 2 supported) ─────────────────────────────────────

describe('sellerId filter — Phase 2 supported path', () => {
  it('returns listings for the given seller', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_B' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings).toHaveLength(2);
  });

  it('total reflects the matched count', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.total).toBe(2);
  });

  it('sets isPartialResult=false when only sellerId is provided', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.isPartialResult).toBe(false);
  });

  it('returns empty list when seller exists but has no listings', async () => {
    const result = await useCase.execute({ sellerId: 'usr_nobody' });
    expect(result.value.listings).toHaveLength(0);
    expect(result.value.isPartialResult).toBe(false);
  });

  it('all returned listings belong to the requested seller', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_other' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings.every((l) => l.sellerId === 'usr_A')).toBe(true);
  });
});

// ─── sellerId + status filter ─────────────────────────────────────────────────

describe('sellerId + status filter', () => {
  it('returns only ACTIVE listings when status=ACTIVE', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.DRAFT });
    const result = await useCase.execute({ sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.ACTIVE);
  });

  it('returns only DRAFT listings when status=DRAFT', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.DRAFT });
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    const result = await useCase.execute({ sellerId: 'usr_A', status: ListingStatus.DRAFT });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.DRAFT);
  });

  it('isPartialResult=false when sellerId + status filter used', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    const result = await useCase.execute({ sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    expect(result.value.isPartialResult).toBe(false);
  });
});

// ─── sellerId + limit ─────────────────────────────────────────────────────────

describe('sellerId + limit', () => {
  it('caps results to the requested limit', async () => {
    for (let i = 0; i < 10; i++) {
      seedListing(repo, { sellerId: 'usr_A' });
    }
    const result = await useCase.execute({ sellerId: 'usr_A', limit: 3 });
    expect(result.value.listings).toHaveLength(3);
    expect(result.value.total).toBe(3);
  });

  it('isPartialResult=false when only sellerId + limit are provided', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A', limit: 10 });
    expect(result.value.isPartialResult).toBe(false);
  });
});

// ─── Phase-3-only filters trigger isPartialResult ─────────────────────────────

describe('Phase-3-only filters set isPartialResult=true', () => {
  it('gameCode-only filter → empty result, isPartialResult=true', async () => {
    seedListing(repo, { gameCode: 'BDO' });
    const result = await useCase.execute({ gameCode: 'BDO' });
    expect(result.value.listings).toHaveLength(0);
    expect(result.value.isPartialResult).toBe(true);
  });

  it('productType-only filter → empty result, isPartialResult=true', async () => {
    seedListing(repo, { productType: ProductType.GAME_ITEM });
    const result = await useCase.execute({ productType: ProductType.GAME_ITEM });
    expect(result.value.listings).toHaveLength(0);
    expect(result.value.isPartialResult).toBe(true);
  });

  it('minPrice-only filter → empty result, isPartialResult=true', async () => {
    seedListing(repo, { price: 100_000 });
    const result = await useCase.execute({ minPrice: 50_000 });
    expect(result.value.listings).toHaveLength(0);
    expect(result.value.isPartialResult).toBe(true);
  });

  it('maxPrice-only filter → empty result, isPartialResult=true', async () => {
    seedListing(repo, { price: 10_000 });
    const result = await useCase.execute({ maxPrice: 50_000 });
    expect(result.value.listings).toHaveLength(0);
    expect(result.value.isPartialResult).toBe(true);
  });

  it('sellerId + gameCode → isPartialResult=true (Phase-3 filter present)', async () => {
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'BDO' });
    const result = await useCase.execute({ sellerId: 'usr_A', gameCode: 'BDO' });
    expect(result.value.isPartialResult).toBe(true);
  });

  it('sellerId + productType → isPartialResult=true', async () => {
    seedListing(repo, { sellerId: 'usr_A', productType: ProductType.GAME_ITEM });
    const result = await useCase.execute({ sellerId: 'usr_A', productType: ProductType.GAME_ITEM });
    expect(result.value.isPartialResult).toBe(true);
  });

  it('sellerId + minPrice → isPartialResult=true', async () => {
    seedListing(repo, { sellerId: 'usr_A', price: 100_000 });
    const result = await useCase.execute({ sellerId: 'usr_A', minPrice: 50_000 });
    expect(result.value.isPartialResult).toBe(true);
  });

  it('sellerId + maxPrice → isPartialResult=true', async () => {
    seedListing(repo, { sellerId: 'usr_A', price: 10_000 });
    const result = await useCase.execute({ sellerId: 'usr_A', maxPrice: 50_000 });
    expect(result.value.isPartialResult).toBe(true);
  });
});

// ─── Phase 2 in-memory post-filter (sellerId + Phase-3 filter) ───────────────

describe('Phase 2 in-memory post-filter (sellerId present)', () => {
  it('gameCode post-filter: keeps only matching gameCode', async () => {
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'BDO' });
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'LINEAGE2' });
    const result = await useCase.execute({ sellerId: 'usr_A', gameCode: 'BDO' });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].gameCode).toBe('BDO');
  });

  it('gameCode post-filter: case-insensitive match', async () => {
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'BDO' });
    const result = await useCase.execute({ sellerId: 'usr_A', gameCode: 'bdo' });
    expect(result.value.listings).toHaveLength(1);
  });

  it('productType post-filter: keeps only matching productType', async () => {
    seedListing(repo, { sellerId: 'usr_A', productType: ProductType.GAME_ITEM });
    seedListing(repo, { sellerId: 'usr_A', productType: ProductType.GAME_CURRENCY });
    const result = await useCase.execute({ sellerId: 'usr_A', productType: ProductType.GAME_ITEM });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].productType).toBe(ProductType.GAME_ITEM);
  });

  it('minPrice post-filter: keeps listings with price >= minPrice', async () => {
    seedListing(repo, { sellerId: 'usr_A', price: 30_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 60_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 100_000 });
    const result = await useCase.execute({ sellerId: 'usr_A', minPrice: 50_000 });
    expect(result.value.listings).toHaveLength(2);
    expect(result.value.listings.every((l) => l.price >= 50_000)).toBe(true);
  });

  it('maxPrice post-filter: keeps listings with price <= maxPrice', async () => {
    seedListing(repo, { sellerId: 'usr_A', price: 20_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 50_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 80_000 });
    const result = await useCase.execute({ sellerId: 'usr_A', maxPrice: 50_000 });
    expect(result.value.listings).toHaveLength(2);
    expect(result.value.listings.every((l) => l.price <= 50_000)).toBe(true);
  });

  it('minPrice + maxPrice post-filter: keeps listings in range (inclusive)', async () => {
    seedListing(repo, { sellerId: 'usr_A', price: 10_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 50_000 });
    seedListing(repo, { sellerId: 'usr_A', price: 100_000 });
    const result = await useCase.execute({ sellerId: 'usr_A', minPrice: 50_000, maxPrice: 100_000 });
    expect(result.value.listings).toHaveLength(2);
  });

  it('combined post-filters all applied together', async () => {
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'BDO', price: 60_000, productType: ProductType.GAME_ITEM });
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'BDO', price: 30_000, productType: ProductType.GAME_ITEM });
    seedListing(repo, { sellerId: 'usr_A', gameCode: 'LINEAGE2', price: 60_000, productType: ProductType.GAME_ITEM });
    const result = await useCase.execute({
      sellerId:    'usr_A',
      gameCode:    'BDO',
      minPrice:    50_000,
      productType: ProductType.GAME_ITEM,
    });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].gameCode).toBe('BDO');
    expect(result.value.listings[0].price).toBeGreaterThanOrEqual(50_000);
  });
});

// ─── Response shape ───────────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('response has listings, total, and isPartialResult', async () => {
    const result = await useCase.execute({});
    expect(result.value).toHaveProperty('listings');
    expect(result.value).toHaveProperty('total');
    expect(result.value).toHaveProperty('isPartialResult');
  });

  it('listings is an array', async () => {
    const result = await useCase.execute({});
    expect(Array.isArray(result.value.listings)).toBe(true);
  });

  it('total is a number', async () => {
    const result = await useCase.execute({});
    expect(typeof result.value.total).toBe('number');
  });

  it('isPartialResult is a boolean', async () => {
    const result = await useCase.execute({});
    expect(typeof result.value.isPartialResult).toBe('boolean');
  });

  it('total equals listings.length', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.total).toBe(result.value.listings.length);
  });
});

// ─── Read model shape for individual items ────────────────────────────────────

describe('read model shape within listings array', () => {
  it('each item contains exactly the expected keys', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    const keys   = Object.keys(result.value.listings[0]).sort();
    expect(keys).toEqual(
      ['listingId', 'sellerId', 'gameCode', 'productType', 'title',
       'price', 'currency', 'quantity', 'status', 'isTerminal',
       'isPurchasable', 'createdAt', 'updatedAt'].sort(),
    );
  });

  it('does not expose version in read model items', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    const dto = result.value.listings[0] as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
  });

  it('does not expose trade or payment fields', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    const dto = result.value.listings[0] as unknown as Record<string, unknown>;
    expect(dto['tradeId']).toBeUndefined();
    expect(dto['buyerId']).toBeUndefined();
    expect(dto['walletId']).toBeUndefined();
  });

  it('isPurchasable=true for ACTIVE listing', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings[0].isPurchasable).toBe(true);
  });

  it('isPurchasable=false for DRAFT listing', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.DRAFT });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings[0].isPurchasable).toBe(false);
  });

  it('isTerminal=true for CLOSED listing', async () => {
    seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.CLOSED });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings[0].isTerminal).toBe(true);
  });
});

// ─── No side effects ──────────────────────────────────────────────────────────

describe('no side effects', () => {
  it('does not change the stored version after a sellerId search', async () => {
    const listing = seedListing(repo, { sellerId: 'usr_A' });
    const vBefore = repo._store.get(listing.id.value)!.version;
    await useCase.execute({ sellerId: 'usr_A' });
    expect(repo._store.get(listing.id.value)!.version).toBe(vBefore);
  });

  it('does not change stored status after a sellerId search', async () => {
    const listing = seedListing(repo, { sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    await useCase.execute({ sellerId: 'usr_A' });
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.ACTIVE);
  });

  it('repo size unchanged after executing the use case', async () => {
    seedListing(repo, { sellerId: 'usr_A' });
    const sizeBefore = repo.size;
    await useCase.execute({ sellerId: 'usr_A' });
    expect(repo.size).toBe(sizeBefore);
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('SearchListingsRequestSchema validation', () => {
  it('passes for an empty object (all fields optional)', () => {
    expect(SearchListingsRequestSchema.safeParse({}).success).toBe(true);
  });

  it('passes with only sellerId', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ sellerId: 'usr_abc' }).success,
    ).toBe(true);
  });

  it('passes with all supported fields', () => {
    expect(
      SearchListingsRequestSchema.safeParse({
        sellerId:    'usr_abc',
        gameCode:    'BDO',
        productType: ProductType.GAME_ITEM,
        status:      ListingStatus.ACTIVE,
        minPrice:    1_000,
        maxPrice:    100_000,
        limit:       20,
      }).success,
    ).toBe(true);
  });

  it('fails when gameCode is an empty string', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ gameCode: '' }).success,
    ).toBe(false);
  });

  it('fails when gameCode exceeds 50 characters', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ gameCode: 'A'.repeat(51) }).success,
    ).toBe(false);
  });

  it('fails when productType is not a valid enum value', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ productType: 'INVALID' }).success,
    ).toBe(false);
  });

  it('fails when status is not a valid enum value', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ status: 'ACTIVE_TYPO' }).success,
    ).toBe(false);
  });

  it('fails when minPrice is 0 (must be positive)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ minPrice: 0 }).success,
    ).toBe(false);
  });

  it('fails when minPrice is negative', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ minPrice: -1 }).success,
    ).toBe(false);
  });

  it('fails when maxPrice is 0 (must be positive)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ maxPrice: 0 }).success,
    ).toBe(false);
  });

  it('fails when minPrice exceeds maxPrice (cross-field validation)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ minPrice: 100_000, maxPrice: 50_000 }).success,
    ).toBe(false);
  });

  it('passes when minPrice equals maxPrice (equal values are valid)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ minPrice: 50_000, maxPrice: 50_000 }).success,
    ).toBe(true);
  });

  it('error path for minPrice > maxPrice is on the minPrice field', () => {
    const result = SearchListingsRequestSchema.safeParse({ minPrice: 200, maxPrice: 100 });
    expect(result.success).toBe(false);
    if (!result.success) {
      const flat = result.error.flatten();
      expect(flat.fieldErrors['minPrice']).toBeDefined();
    }
  });

  it('fails when limit is 0', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ limit: 0 }).success,
    ).toBe(false);
  });

  it('fails when limit exceeds 100', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ limit: 101 }).success,
    ).toBe(false);
  });

  it('fails when limit is not an integer', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ limit: 2.5 }).success,
    ).toBe(false);
  });

  it('passes with limit=1 (minimum boundary)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ limit: 1 }).success,
    ).toBe(true);
  });

  it('passes with limit=100 (maximum boundary)', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ limit: 100 }).success,
    ).toBe(true);
  });

  it('fails when sellerId is an empty string', () => {
    expect(
      SearchListingsRequestSchema.safeParse({ sellerId: '' }).success,
    ).toBe(false);
  });
});
