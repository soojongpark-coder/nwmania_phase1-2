/**
 * GetListingsBySellerUseCase — unit tests.
 *
 * No DB, no HTTP, no event bus. Pure application + domain logic.
 *
 * Covers:
 *   1. Empty result — unknown seller or seller with no listings.
 *   2. Basic retrieval — all listings returned for a given seller.
 *   3. Status filter — only listings matching the requested status are included.
 *   4. Limit — result set is capped when limit is provided.
 *   5. Ordering — results are ordered most-recent-first (createdAt DESC).
 *   6. Read model shape — fields, types, convenience flags, no internal leakage.
 *   7. Isolation — listings from other sellers never appear in the response.
 *   8. No side effects — repository and aggregate state unchanged after read.
 *   9. Schema validation — GetListingsBySellerRequestSchema rejects malformed input.
 */
import { GetListingsBySellerUseCase }   from './GetListingsBySellerUseCase';
import {
  GetListingsBySellerRequestSchema,
} from '../dtos/GetListingsBySellerRequest.dto';
import { InMemoryListingRepository }    from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                      from '../../domain/entities/Listing.entity';
import { ListingId }                    from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }                from '../../domain/enums/ListingStatus.enum';
import { ProductType }                  from '../../domain/enums/ProductType.enum';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

let _seedTime = new Date('2024-01-01T00:00:00Z').getTime();

function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
  overrides: Partial<{
    sellerId: string;
    title: string;
    price: number;
    quantity: number;
    gameCode: string;
    createdAt: Date;
  }> = {},
): Listing {
  // Advance the seed clock so each call produces a unique, ordered timestamp.
  const createdAt = overrides.createdAt ?? new Date(_seedTime);
  _seedTime += 1_000;

  const listing = Listing.reconstitute({
    id:          ListingId.generate().value,
    sellerId:    overrides.sellerId ?? 'usr_seller',
    gameCode:    overrides.gameCode ?? 'BDO',
    productType: ProductType.GAME_ITEM,
    title:       overrides.title    ?? 'Sharp Kzarka Longsword +15',
    price:       overrides.price    ?? 50_000,
    currency:    'KRW',
    quantity:    overrides.quantity ?? 3,
    status,
    version:     1,
    createdAt,
    updatedAt:   new Date(createdAt.getTime()),
  });
  repo.seed(listing);
  return listing;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: GetListingsBySellerUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new GetListingsBySellerUseCase(repo);
  _seedTime = new Date('2024-01-01T00:00:00Z').getTime();
});

// ─── Empty result ─────────────────────────────────────────────────────────────

describe('empty result', () => {
  it('returns success even when seller has no listings', async () => {
    const result = await useCase.execute({ sellerId: 'usr_nobody' });
    expect(result.isSuccess).toBe(true);
  });

  it('returns an empty listings array for an unknown seller', async () => {
    const result = await useCase.execute({ sellerId: 'usr_nobody' });
    expect(result.value.listings).toHaveLength(0);
  });

  it('returns total = 0 when seller has no listings', async () => {
    const result = await useCase.execute({ sellerId: 'usr_nobody' });
    expect(result.value.total).toBe(0);
  });

  it('returns empty array even when other sellers have listings', async () => {
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_other' });
    const result = await useCase.execute({ sellerId: 'usr_nobody' });
    expect(result.value.listings).toHaveLength(0);
  });

  it('returns empty array when seller has listings but none match the status filter', async () => {
    seedListing(repo, ListingStatus.DRAFT, { sellerId: 'usr_A' });
    const result = await useCase.execute({ sellerId: 'usr_A', status: ListingStatus.ACTIVE });
    expect(result.value.listings).toHaveLength(0);
  });
});

// ─── Basic retrieval ──────────────────────────────────────────────────────────

describe('basic retrieval', () => {
  it('returns all listings for the seller', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.CLOSED);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.listings).toHaveLength(3);
  });

  it('total matches listings.length', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.total).toBe(result.value.listings.length);
  });

  it('returns the correct listingId in each read model', async () => {
    const a = seedListing(repo, ListingStatus.ACTIVE);
    const b = seedListing(repo, ListingStatus.DRAFT);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const ids = result.value.listings.map((l) => l.listingId);
    expect(ids).toContain(a.id.value);
    expect(ids).toContain(b.id.value);
  });

  it('all returned listings belong to the requested seller', async () => {
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_A' });
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_A' });
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_B' });
    const result = await useCase.execute({ sellerId: 'usr_A' });
    expect(result.value.listings.every((l) => l.sellerId === 'usr_A')).toBe(true);
  });
});

// ─── Seller isolation ─────────────────────────────────────────────────────────

describe('seller isolation', () => {
  it('does not include listings from other sellers', async () => {
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_target' });
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_other' });
    const result = await useCase.execute({ sellerId: 'usr_target' });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].sellerId).toBe('usr_target');
  });

  it('returns exactly 2 listings when seller has 2 and another seller has 5', async () => {
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_target' });
    seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_target' });
    for (let i = 0; i < 5; i++) {
      seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_noise' });
    }
    const result = await useCase.execute({ sellerId: 'usr_target' });
    expect(result.value.total).toBe(2);
  });
});

// ─── Status filter ────────────────────────────────────────────────────────────

describe('status filter', () => {
  it('returns only ACTIVE listings when status=ACTIVE is requested', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.CLOSED);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.ACTIVE });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.ACTIVE);
  });

  it('returns only DRAFT listings when status=DRAFT is requested', async () => {
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.DRAFT });
    expect(result.value.listings).toHaveLength(2);
    expect(result.value.listings.every((l) => l.status === ListingStatus.DRAFT)).toBe(true);
  });

  it('returns only CLOSED listings when status=CLOSED is requested', async () => {
    seedListing(repo, ListingStatus.CLOSED);
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.CLOSED });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.CLOSED);
  });

  it('returns only SOLD_OUT listings when status=SOLD_OUT is requested', async () => {
    seedListing(repo, ListingStatus.SOLD_OUT);
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.SOLD_OUT });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.SOLD_OUT);
  });

  it('returns only SUSPENDED listings when status=SUSPENDED is requested', async () => {
    seedListing(repo, ListingStatus.SUSPENDED);
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.SUSPENDED });
    expect(result.value.listings).toHaveLength(1);
    expect(result.value.listings[0].status).toBe(ListingStatus.SUSPENDED);
  });

  it('total reflects the filtered count, not the all-listing count', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.CLOSED);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.ACTIVE });
    expect(result.value.total).toBe(1);
  });

  it('returns all statuses when no status filter is provided', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    seedListing(repo, ListingStatus.CLOSED);
    seedListing(repo, ListingStatus.SOLD_OUT);
    seedListing(repo, ListingStatus.SUSPENDED);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.total).toBe(5);
  });
});

// ─── Limit ────────────────────────────────────────────────────────────────────

describe('limit', () => {
  it('returns at most limit results', async () => {
    for (let i = 0; i < 10; i++) {
      seedListing(repo, ListingStatus.ACTIVE);
    }
    const result = await useCase.execute({ sellerId: 'usr_seller', limit: 3 });
    expect(result.value.listings).toHaveLength(3);
    expect(result.value.total).toBe(3);
  });

  it('returns all results when limit exceeds total count', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    const result = await useCase.execute({ sellerId: 'usr_seller', limit: 50 });
    expect(result.value.listings).toHaveLength(2);
  });

  it('limit=1 returns exactly one listing', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller', limit: 1 });
    expect(result.value.listings).toHaveLength(1);
  });

  it('limit interacts correctly with status filter', async () => {
    for (let i = 0; i < 5; i++) {
      seedListing(repo, ListingStatus.ACTIVE);
    }
    seedListing(repo, ListingStatus.DRAFT);
    const result = await useCase.execute({
      sellerId: 'usr_seller',
      status:   ListingStatus.ACTIVE,
      limit:    2,
    });
    expect(result.value.listings).toHaveLength(2);
    expect(result.value.listings.every((l) => l.status === ListingStatus.ACTIVE)).toBe(true);
  });
});

// ─── Ordering ─────────────────────────────────────────────────────────────────

describe('ordering — most recent first', () => {
  it('first result has the most recent createdAt', async () => {
    // Seed in ascending order; repository must return descending.
    const older  = seedListing(repo, ListingStatus.ACTIVE, {
      createdAt: new Date('2024-01-01T00:00:00Z'),
    });
    const newer  = seedListing(repo, ListingStatus.ACTIVE, {
      createdAt: new Date('2024-06-01T00:00:00Z'),
    });
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.listings[0].listingId).toBe(newer.id.value);
    expect(result.value.listings[1].listingId).toBe(older.id.value);
  });

  it('with limit=1 the single result is the most recently created', async () => {
    seedListing(repo, ListingStatus.ACTIVE, { createdAt: new Date('2023-01-01T00:00:00Z') });
    const newest = seedListing(repo, ListingStatus.ACTIVE, { createdAt: new Date('2025-01-01T00:00:00Z') });
    const result = await useCase.execute({ sellerId: 'usr_seller', limit: 1 });
    expect(result.value.listings[0].listingId).toBe(newest.id.value);
  });
});

// ─── Read model shape ─────────────────────────────────────────────────────────

describe('read model shape', () => {
  it('each listing read model contains exactly the expected top-level keys', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const keys   = Object.keys(result.value.listings[0]).sort();
    expect(keys).toEqual(
      ['listingId', 'sellerId', 'gameCode', 'productType', 'title',
       'price', 'currency', 'quantity', 'status', 'isTerminal',
       'isPurchasable', 'createdAt', 'updatedAt'].sort(),
    );
  });

  it('does not expose version', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const dto = result.value.listings[0] as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
  });

  it('does not expose trade, wallet, or payment fields', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const dto = result.value.listings[0] as unknown as Record<string, unknown>;
    expect(dto['tradeId']).toBeUndefined();
    expect(dto['buyerId']).toBeUndefined();
    expect(dto['walletId']).toBeUndefined();
    expect(dto['paymentId']).toBeUndefined();
  });

  it('createdAt and updatedAt are ISO 8601 strings', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const dto = result.value.listings[0];
    expect(dto.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(dto.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(dto.createdAt)).not.toThrow();
    expect(() => new Date(dto.updatedAt)).not.toThrow();
  });

  it('isTerminal=true for CLOSED listing', async () => {
    seedListing(repo, ListingStatus.CLOSED);
    const result = await useCase.execute({ sellerId: 'usr_seller', status: ListingStatus.CLOSED });
    expect(result.value.listings[0].isTerminal).toBe(true);
  });

  it('isTerminal=false for ACTIVE listing', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.listings[0].isTerminal).toBe(false);
  });

  it('isPurchasable=true only for ACTIVE listing', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.listings[0].isPurchasable).toBe(true);
  });

  it('isPurchasable=false for DRAFT listing', async () => {
    seedListing(repo, ListingStatus.DRAFT);
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value.listings[0].isPurchasable).toBe(false);
  });

  it('field values match the seeded listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, {
      title: 'Dandelion Longbow', price: 120_000, quantity: 2, gameCode: 'BDO',
    });
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    const dto    = result.value.listings[0];
    expect(dto.listingId).toBe(listing.id.value);
    expect(dto.title).toBe('Dandelion Longbow');
    expect(dto.price).toBe(120_000);
    expect(dto.quantity).toBe(2);
    expect(dto.gameCode).toBe('BDO');
  });
});

// ─── No side effects ──────────────────────────────────────────────────────────

describe('no side effects', () => {
  it('does not change the stored version of any listing', async () => {
    const a = seedListing(repo, ListingStatus.ACTIVE);
    const b = seedListing(repo, ListingStatus.DRAFT);
    const vA = repo._store.get(a.id.value)!.version;
    const vB = repo._store.get(b.id.value)!.version;

    await useCase.execute({ sellerId: 'usr_seller' });

    expect(repo._store.get(a.id.value)!.version).toBe(vA);
    expect(repo._store.get(b.id.value)!.version).toBe(vB);
  });

  it('does not change the stored status of any listing', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute({ sellerId: 'usr_seller' });
    const stored = Array.from(repo._store.values());
    expect(stored.every((s) => s.status === ListingStatus.ACTIVE)).toBe(true);
  });

  it('does not raise domain events on the loaded aggregates', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute({ sellerId: 'usr_seller' });
    const reloaded = await repo.findBySellerId('usr_seller');
    expect(reloaded.every((l) => l.peekDomainEvents().length === 0)).toBe(true);
  });

  it('repo size is unchanged after executing the use case', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    seedListing(repo, ListingStatus.DRAFT);
    const sizeBefore = repo.size;
    await useCase.execute({ sellerId: 'usr_seller' });
    expect(repo.size).toBe(sizeBefore);
  });
});

// ─── Response shape (top-level) ───────────────────────────────────────────────

describe('response DTO top-level shape', () => {
  it('response has listings and total properties', async () => {
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(result.value).toHaveProperty('listings');
    expect(result.value).toHaveProperty('total');
  });

  it('listings is an array', async () => {
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(Array.isArray(result.value.listings)).toBe(true);
  });

  it('total is a number', async () => {
    const result = await useCase.execute({ sellerId: 'usr_seller' });
    expect(typeof result.value.total).toBe('number');
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('GetListingsBySellerRequestSchema validation', () => {
  it('passes for a minimal valid request (sellerId only)', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc' }).success,
    ).toBe(true);
  });

  it('passes with a valid status and limit', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({
        sellerId: 'usr_abc',
        status:   ListingStatus.ACTIVE,
        limit:    50,
      }).success,
    ).toBe(true);
  });

  it('fails when sellerId is missing', () => {
    expect(GetListingsBySellerRequestSchema.safeParse({}).success).toBe(false);
  });

  it('fails when sellerId is an empty string', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: '' }).success,
    ).toBe(false);
  });

  it('fails when sellerId exceeds 128 characters', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'a'.repeat(129) }).success,
    ).toBe(false);
  });

  it('fails when limit is 0', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', limit: 0 }).success,
    ).toBe(false);
  });

  it('fails when limit exceeds 200', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', limit: 201 }).success,
    ).toBe(false);
  });

  it('fails when limit is not an integer', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', limit: 1.5 }).success,
    ).toBe(false);
  });

  it('fails when status is an invalid string', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', status: 'INVALID' }).success,
    ).toBe(false);
  });

  it('error is reported on the sellerId field path when sellerId is missing', () => {
    const result = GetListingsBySellerRequestSchema.safeParse({});
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['sellerId']).toBeDefined();
    }
  });

  it('passes with limit=1 (minimum boundary)', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', limit: 1 }).success,
    ).toBe(true);
  });

  it('passes with limit=200 (maximum boundary)', () => {
    expect(
      GetListingsBySellerRequestSchema.safeParse({ sellerId: 'usr_abc', limit: 200 }).success,
    ).toBe(true);
  });
});
