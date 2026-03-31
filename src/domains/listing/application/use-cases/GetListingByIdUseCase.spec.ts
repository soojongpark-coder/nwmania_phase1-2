/**
 * GetListingByIdUseCase — unit tests.
 *
 * No DB, no HTTP, no event bus. Pure application + domain logic.
 *
 * Covers:
 *   1. Happy path — correct read model returned for each listing status.
 *   2. Not-found guard — NotFoundException when ID is unknown.
 *   3. Read model shape — all expected fields, correct types, no internal leakage.
 *   4. Convenience flags — isTerminal, isPurchasable match the listing status.
 *   5. No side effects — repository and aggregate state unchanged after read.
 *   6. Schema validation — GetListingByIdRequestSchema rejects malformed IDs.
 */
import { GetListingByIdUseCase }     from './GetListingByIdUseCase';
import {
  GetListingByIdRequestSchema,
} from '../dtos/GetListingByIdRequest.dto';
import { InMemoryListingRepository } from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                   from '../../domain/entities/Listing.entity';
import { ListingId }                 from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }             from '../../domain/enums/ListingStatus.enum';
import { ProductType }               from '../../domain/enums/ProductType.enum';
import { NotFoundException }         from '../../../../shared/domain/exceptions/ApplicationException';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
  overrides: Partial<{
    title: string; price: number; quantity: number; sellerId: string; gameCode: string;
  }> = {},
): Listing {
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
    createdAt:   new Date('2024-01-01T00:00:00Z'),
    updatedAt:   new Date('2024-06-01T00:00:00Z'),
  });
  repo.seed(listing);
  return listing;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: GetListingByIdUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new GetListingByIdUseCase(repo);
});

// ─── Not-found guard ──────────────────────────────────────────────────────────

describe('not-found guard', () => {
  it('returns failure for an unknown listing ID', async () => {
    const result = await useCase.execute({ listingId: ListingId.generate().value });
    expect(result.isFailure).toBe(true);
  });

  it('error is NotFoundException', async () => {
    const result = await useCase.execute({ listingId: ListingId.generate().value });
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('NotFoundException has httpStatus 404', async () => {
    const result = await useCase.execute({ listingId: ListingId.generate().value });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('error message includes the requested ID', async () => {
    const id     = ListingId.generate().value;
    const result = await useCase.execute({ listingId: id });
    expect(result.error.message).toContain(id);
  });

  it('returns failure even when other listings exist in the repo', async () => {
    seedListing(repo, ListingStatus.ACTIVE);
    const result = await useCase.execute({ listingId: ListingId.generate().value });
    expect(result.isFailure).toBe(true);
  });
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('returns success for an existing listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('returns the correct listingId', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.listingId).toBe(listing.id.value);
  });

  it('returns the correct sellerId', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { sellerId: 'usr_A' });
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.sellerId).toBe('usr_A');
  });

  it('returns the correct gameCode', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { gameCode: 'LINEAGE2' });
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.gameCode).toBe('LINEAGE2');
  });

  it('returns the correct title', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { title: 'My Item' });
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.title).toBe('My Item');
  });

  it('returns the correct price', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { price: 99_000 });
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.price).toBe(99_000);
  });

  it('returns the correct quantity', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE, { quantity: 7 });
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.quantity).toBe(7);
  });

  it('returns createdAt and updatedAt as ISO 8601 strings', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
    expect(() => new Date(result.value.updatedAt)).not.toThrow();
  });
});

// ─── Convenience flags ────────────────────────────────────────────────────────

describe('convenience flags — isTerminal and isPurchasable', () => {
  it('ACTIVE: isTerminal=false, isPurchasable=true', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.isTerminal).toBe(false);
    expect(result.value.isPurchasable).toBe(true);
  });

  it('DRAFT: isTerminal=false, isPurchasable=false', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.isTerminal).toBe(false);
    expect(result.value.isPurchasable).toBe(false);
  });

  it('SOLD_OUT: isTerminal=false, isPurchasable=false', async () => {
    const listing = seedListing(repo, ListingStatus.SOLD_OUT);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.isTerminal).toBe(false);
    expect(result.value.isPurchasable).toBe(false);
  });

  it('SUSPENDED: isTerminal=false, isPurchasable=false', async () => {
    const listing = seedListing(repo, ListingStatus.SUSPENDED);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.isTerminal).toBe(false);
    expect(result.value.isPurchasable).toBe(false);
  });

  it('CLOSED: isTerminal=true, isPurchasable=false', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect(result.value.isTerminal).toBe(true);
    expect(result.value.isPurchasable).toBe(false);
  });
});

// ─── Read model shape ─────────────────────────────────────────────────────────

describe('read model shape', () => {
  it('contains exactly the expected top-level keys', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    const keys    = Object.keys(result.value).sort();
    expect(keys).toEqual(
      ['listingId', 'sellerId', 'gameCode', 'productType', 'title',
       'price', 'currency', 'quantity', 'status', 'isTerminal',
       'isPurchasable', 'createdAt', 'updatedAt'].sort(),
    );
  });

  it('does not expose version', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    expect((result.value as unknown as Record<string, unknown>)['version']).toBeUndefined();
  });

  it('does not expose trade, wallet, or payment fields', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ listingId: listing.id.value });
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['tradeId']).toBeUndefined();
    expect(dto['buyerId']).toBeUndefined();
    expect(dto['walletId']).toBeUndefined();
    expect(dto['paymentId']).toBeUndefined();
  });
});

// ─── No side effects ──────────────────────────────────────────────────────────

describe('no side effects', () => {
  it('does not change the stored version', async () => {
    const listing      = seedListing(repo, ListingStatus.ACTIVE);
    const versionBefore = repo._store.get(listing.id.value)!.version;

    await useCase.execute({ listingId: listing.id.value });

    expect(repo._store.get(listing.id.value)!.version).toBe(versionBefore);
  });

  it('does not change the stored status', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute({ listingId: listing.id.value });
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.ACTIVE);
  });

  it('does not raise or drain domain events on the reloaded aggregate', async () => {
    const listing  = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute({ listingId: listing.id.value });
    const reloaded = await repo.findById(listing.id);
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('GetListingByIdRequestSchema validation', () => {
  it('passes for a valid UUID v4', () => {
    expect(
      GetListingByIdRequestSchema.safeParse({ listingId: ListingId.generate().value }).success,
    ).toBe(true);
  });

  it('fails when listingId is missing', () => {
    expect(GetListingByIdRequestSchema.safeParse({}).success).toBe(false);
  });

  it('fails when listingId is not a UUID', () => {
    expect(
      GetListingByIdRequestSchema.safeParse({ listingId: 'not-a-uuid' }).success,
    ).toBe(false);
  });

  it('fails when listingId is an empty string', () => {
    expect(
      GetListingByIdRequestSchema.safeParse({ listingId: '' }).success,
    ).toBe(false);
  });

  it('error is reported on the listingId field path', () => {
    const result = GetListingByIdRequestSchema.safeParse({ listingId: 'bad' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['listingId']).toBeDefined();
    }
  });
});
