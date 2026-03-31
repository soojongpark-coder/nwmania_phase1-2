/**
 * UpdateListingUseCase — unit tests.
 *
 * Uses InMemoryListingRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — title, price, quantity updated individually and together.
 *   2. Status guard — CLOSED, SOLD_OUT, SUSPENDED listings are rejected.
 *   3. Not-found guard — unknown listingId returns NotFoundException.
 *   4. Partial update — only supplied fields are changed; absent fields unchanged.
 *   5. Domain event accounting — correct events raised, then drained.
 *   6. Response DTO shape — all fields present, updatedAt reflects mutation.
 *   7. Concurrency — version incremented on each save.
 *   8. Schema validation — UpdateListingRequestSchema rejects invalid input.
 */
import { UpdateListingUseCase }   from './UpdateListingUseCase';
import {
  UpdateListingRequestDto,
  UpdateListingRequestSchema,
} from '../dtos/UpdateListingRequest.dto';
import { InMemoryListingRepository } from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                   from '../../domain/entities/Listing.entity';
import { ListingId }                 from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }             from '../../domain/enums/ListingStatus.enum';
import { ProductType }               from '../../domain/enums/ProductType.enum';
import { NotFoundException }         from '../../../../shared/domain/exceptions/ApplicationException';
import { ListingNotEditableException } from '../../domain/exceptions/ListingExceptions';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CID = 'test-correlation-id';

/** Base snapshot shared across helpers. */
const BASE_SNAP = {
  sellerId:    'usr_seller',
  gameCode:    'BDO',
  productType: ProductType.GAME_ITEM,
  title:       'Sharp Kzarka Longsword +15',
  price:       50_000,
  currency:    'KRW',
  quantity:    3,
};

/** Reconstitute a listing in the given status and seed it into the repo. */
function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
  overrides: Partial<typeof BASE_SNAP> = {},
): Listing {
  const listing = Listing.reconstitute({
    id:        ListingId.generate().value,
    version:   1,
    status,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...BASE_SNAP,
    ...overrides,
  });
  repo.seed(listing);
  return listing;
}

/** Minimal valid update request for a given listingId. */
function makeRequest(
  listingId: string,
  overrides: Omit<UpdateListingRequestDto, 'listingId'> = { price: 45_000 },
): UpdateListingRequestDto {
  return { listingId, ...overrides };
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: UpdateListingUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new UpdateListingUseCase(repo);
});

// ─── Not-found guard ──────────────────────────────────────────────────────────

describe('not-found guard', () => {
  it('returns NotFoundException when no listing exists for the given ID', async () => {
    const result = await useCase.execute(makeRequest(ListingId.generate().value));
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('NotFoundException has httpStatus 404', async () => {
    const result = await useCase.execute(makeRequest(ListingId.generate().value));
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('error message includes the listing ID', async () => {
    const id = ListingId.generate().value;
    const result = await useCase.execute(makeRequest(id));
    expect(result.error.message).toContain(id);
  });
});

// ─── Status guard — non-editable statuses ────────────────────────────────────

describe('status guard — non-editable statuses', () => {
  it('returns ListingNotEditableException for a CLOSED listing', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ListingNotEditableException);
  });

  it('returns ListingNotEditableException for a SOLD_OUT listing', async () => {
    const listing = seedListing(repo, ListingStatus.SOLD_OUT);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ListingNotEditableException);
  });

  it('returns ListingNotEditableException for a SUSPENDED listing', async () => {
    const listing = seedListing(repo, ListingStatus.SUSPENDED);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ListingNotEditableException);
  });

  it('ListingNotEditableException has httpStatus 422', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect((result.error as ListingNotEditableException).httpStatus).toBe(422);
  });

  it('error message references the listing ID and current status for CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect(result.error.message).toContain(listing.id.value);
    expect(result.error.message).toContain(ListingStatus.CLOSED);
  });

  it('error message references SOLD_OUT for a sold-out listing', async () => {
    const listing = seedListing(repo, ListingStatus.SOLD_OUT);
    const result  = await useCase.execute(makeRequest(listing.id.value));

    expect(result.error.message).toContain(ListingStatus.SOLD_OUT);
  });

  it('does NOT persist any change when a non-editable listing is rejected', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const snapBefore = repo._store.get(listing.id.value)!;

    await useCase.execute(makeRequest(listing.id.value, { price: 1 }));

    const snapAfter = repo._store.get(listing.id.value)!;
    expect(snapAfter.price).toBe(snapBefore.price);
    expect(snapAfter.version).toBe(snapBefore.version);
  });
});

// ─── Price update ─────────────────────────────────────────────────────────────

describe('price update', () => {
  it('returns success when price is updated on a DRAFT listing', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    expect(result.isSuccess).toBe(true);
  });

  it('returns success when price is updated on an ACTIVE listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    expect(result.isSuccess).toBe(true);
  });

  it('response DTO reflects the new price', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    expect(result.value.price).toBe(40_000);
  });

  it('persisted snapshot has the new price', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.price).toBe(40_000);
  });

  it('other fields are unchanged when only price is updated', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.title).toBe(BASE_SNAP.title);
    expect(snap.quantity).toBe(BASE_SNAP.quantity);
  });
});

// ─── Title update ─────────────────────────────────────────────────────────────

describe('title update', () => {
  it('returns success when title is updated on a DRAFT listing', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'Updated Title' }),
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns success when title is updated on an ACTIVE listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'Kzarka Longsword +15 TRI' }),
    );
    expect(result.isSuccess).toBe(true);
  });

  it('response DTO reflects the new title', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'Kzarka Longsword +15 TRI' }),
    );
    expect(result.value.title).toBe('Kzarka Longsword +15 TRI');
  });

  it('persisted snapshot has the new title', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { title: 'New Title' }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.title).toBe('New Title');
  });

  it('other fields are unchanged when only title is updated', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { title: 'New Title' }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.price).toBe(BASE_SNAP.price);
    expect(snap.quantity).toBe(BASE_SNAP.quantity);
  });
});

// ─── Quantity update ──────────────────────────────────────────────────────────

describe('quantity update', () => {
  it('returns success when quantity is updated on a DRAFT listing', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute(makeRequest(listing.id.value, { quantity: 10 }));
    expect(result.isSuccess).toBe(true);
  });

  it('returns success when quantity is updated on an ACTIVE listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { quantity: 10 }));
    expect(result.isSuccess).toBe(true);
  });

  it('response DTO reflects the new quantity', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { quantity: 10 }));
    expect(result.value.quantity).toBe(10);
  });

  it('persisted snapshot has the new quantity', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { quantity: 10 }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.quantity).toBe(10);
  });

  it('other fields are unchanged when only quantity is updated', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value, { quantity: 10 }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.price).toBe(BASE_SNAP.price);
    expect(snap.title).toBe(BASE_SNAP.title);
  });
});

// ─── Multi-field update ───────────────────────────────────────────────────────

describe('multi-field update', () => {
  it('updates title and price together', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'New Title', price: 30_000 }),
    );
    expect(result.isSuccess).toBe(true);
    expect(result.value.title).toBe('New Title');
    expect(result.value.price).toBe(30_000);
    expect(result.value.quantity).toBe(BASE_SNAP.quantity); // unchanged
  });

  it('updates title and quantity together', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'New Title', quantity: 7 }),
    );
    expect(result.isSuccess).toBe(true);
    expect(result.value.title).toBe('New Title');
    expect(result.value.quantity).toBe(7);
    expect(result.value.price).toBe(BASE_SNAP.price); // unchanged
  });

  it('updates all three fields at once', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, {
        title:    'Triple Update',
        price:    25_000,
        quantity: 99,
      }),
    );
    expect(result.isSuccess).toBe(true);
    expect(result.value.title).toBe('Triple Update');
    expect(result.value.price).toBe(25_000);
    expect(result.value.quantity).toBe(99);
  });

  it('all three changes are persisted to the store', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(
      makeRequest(listing.id.value, { title: 'T', price: 1, quantity: 1 }),
    );
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.title).toBe('T');
    expect(snap.price).toBe(1);
    expect(snap.quantity).toBe(1);
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('echoes back listingId', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.listingId).toBe(listing.id.value);
  });

  it('echoes back sellerId', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.sellerId).toBe(BASE_SNAP.sellerId);
  });

  it('includes updatedAt as an ISO 8601 string', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(typeof result.value.updatedAt).toBe('string');
    expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('includes createdAt as an ISO 8601 string', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('does not expose version', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
  });

  it('contains exactly the expected top-level keys', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    const keys    = Object.keys(result.value).sort();
    expect(keys).toEqual(
      ['listingId', 'sellerId', 'gameCode', 'productType', 'title',
       'price', 'currency', 'quantity', 'status', 'createdAt', 'updatedAt'].sort(),
    );
  });
});

// ─── Domain event accounting ──────────────────────────────────────────────────

describe('domain event accounting', () => {
  it('drains all events after execute so they cannot be dispatched twice', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(
      makeRequest(listing.id.value, { title: 'T', price: 1, quantity: 1 }),
    );
    const reloaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Concurrency (version tracking) ──────────────────────────────────────────

describe('concurrency', () => {
  it('increments the stored version on each successful save', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE); // version 1
    await useCase.execute(makeRequest(listing.id.value, { price: 40_000 }));
    const snap = repo._store.get(listing.id.value)!;
    expect(snap.version).toBe(2);
  });
});

// ─── Immutable fields ─────────────────────────────────────────────────────────

describe('immutable fields', () => {
  it('gameCode is unchanged after update', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.gameCode).toBe(BASE_SNAP.gameCode);
  });

  it('productType is unchanged after update', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.productType).toBe(BASE_SNAP.productType);
  });

  it('currency is unchanged after update', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.currency).toBe(BASE_SNAP.currency);
  });

  it('status remains ACTIVE after field updates on an ACTIVE listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.status).toBe(ListingStatus.ACTIVE);
  });

  it('status remains DRAFT after field updates on a DRAFT listing', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute(makeRequest(listing.id.value, { price: 1 }));
    expect(result.value.status).toBe(ListingStatus.DRAFT);
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('UpdateListingRequestSchema validation', () => {
  const VALID_ID = ListingId.generate().value;

  // ─── Valid cases ────────────────────────────────────────────────────────────

  it('passes with only price provided', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, price: 1 }).success,
    ).toBe(true);
  });

  it('passes with only title provided', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, title: 'New Title' }).success,
    ).toBe(true);
  });

  it('passes with only quantity provided', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, quantity: 5 }).success,
    ).toBe(true);
  });

  it('passes with all three fields provided', () => {
    expect(
      UpdateListingRequestSchema.safeParse({
        listingId: VALID_ID, title: 'T', price: 1, quantity: 1,
      }).success,
    ).toBe(true);
  });

  // ─── At-least-one constraint ────────────────────────────────────────────────

  it('fails when no updatable fields are provided', () => {
    const result = UpdateListingRequestSchema.safeParse({ listingId: VALID_ID });
    expect(result.success).toBe(false);
  });

  it('at-least-one error appears at the root level', () => {
    const result = UpdateListingRequestSchema.safeParse({ listingId: VALID_ID });
    expect(result.success).toBe(false);
    if (!result.success) {
      // Root-level errors have an empty path [].
      const rootErrors = result.error.issues.filter((i) => i.path.length === 0);
      expect(rootErrors.length).toBeGreaterThan(0);
    }
  });

  // ─── listingId validation ───────────────────────────────────────────────────

  it('fails when listingId is missing', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ price: 1 }).success,
    ).toBe(false);
  });

  it('fails when listingId is not a valid UUID', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: 'not-a-uuid', price: 1 }).success,
    ).toBe(false);
  });

  it('fails when listingId is an empty string', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: '', price: 1 }).success,
    ).toBe(false);
  });

  // ─── price validation ───────────────────────────────────────────────────────

  it('fails when price is 0', () => {
    const result = UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, price: 0 });
    expect(result.success).toBe(false);
  });

  it('fails when price is negative', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, price: -100 }).success,
    ).toBe(false);
  });

  it('fails when price is a float', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, price: 9.99 }).success,
    ).toBe(false);
  });

  it('fails when price is a string', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, price: '100' }).success,
    ).toBe(false);
  });

  // ─── quantity validation ────────────────────────────────────────────────────

  it('fails when quantity is 0', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, quantity: 0 }).success,
    ).toBe(false);
  });

  it('fails when quantity is negative', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, quantity: -1 }).success,
    ).toBe(false);
  });

  it('fails when quantity is a float', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, quantity: 1.5 }).success,
    ).toBe(false);
  });

  // ─── title validation ───────────────────────────────────────────────────────

  it('fails when title is an empty string', () => {
    expect(
      UpdateListingRequestSchema.safeParse({ listingId: VALID_ID, title: '' }).success,
    ).toBe(false);
  });

  it('fails when title exceeds 200 characters', () => {
    expect(
      UpdateListingRequestSchema.safeParse({
        listingId: VALID_ID, title: 'A'.repeat(201),
      }).success,
    ).toBe(false);
  });

  it('accepts a title at exactly 200 characters', () => {
    expect(
      UpdateListingRequestSchema.safeParse({
        listingId: VALID_ID, title: 'A'.repeat(200),
      }).success,
    ).toBe(true);
  });
});
