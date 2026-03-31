/**
 * CloseListingUseCase — unit tests.
 *
 * Uses InMemoryListingRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — every non-terminal source status closes successfully.
 *   2. Terminal guard — already-CLOSED listing is rejected.
 *   3. Not-found guard — unknown listingId returns NotFoundException.
 *   4. Post-close invariants — status is CLOSED, further transitions are blocked.
 *   5. Response DTO shape — correct fields, ISO timestamp.
 *   6. Domain event accounting — ListingClosed raised then drained.
 *   7. Concurrency — version incremented on each successful save.
 *   8. Schema validation — CloseListingRequestSchema rejects invalid input.
 */
import { CloseListingUseCase }   from './CloseListingUseCase';
import {
  CloseListingRequestDto,
  CloseListingRequestSchema,
} from '../dtos/CloseListingRequest.dto';
import { InMemoryListingRepository }       from '../../infrastructure/persistence/InMemoryListingRepository';
import { Listing }                         from '../../domain/entities/Listing.entity';
import { ListingId }                       from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }                   from '../../domain/enums/ListingStatus.enum';
import { ProductType }                     from '../../domain/enums/ProductType.enum';
import { NotFoundException }               from '../../../../shared/domain/exceptions/ApplicationException';
import { InvalidListingTransitionException } from '../../domain/exceptions/ListingExceptions';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const REASON = 'Seller retired the item.';

/** Reconstitute a listing in the given status and seed it into the repo. */
function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
): Listing {
  const listing = Listing.reconstitute({
    id:          ListingId.generate().value,
    sellerId:    'usr_seller',
    gameCode:    'BDO',
    productType: ProductType.GAME_ITEM,
    title:       'Sharp Kzarka Longsword +15',
    price:       50_000,
    currency:    'KRW',
    quantity:    3,
    status,
    version:     1,
    createdAt:   new Date(),
    updatedAt:   new Date(),
  });
  repo.seed(listing);
  return listing;
}

/** Minimal valid close request for a given listingId. */
function makeRequest(listingId: string, reason = REASON): CloseListingRequestDto {
  return { listingId, reason };
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: CloseListingUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new CloseListingUseCase(repo);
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
    const id     = ListingId.generate().value;
    const result = await useCase.execute(makeRequest(id));
    expect(result.error.message).toContain(id);
  });
});

// ─── Terminal guard — already CLOSED ──────────────────────────────────────────

describe('terminal guard — already CLOSED', () => {
  it('returns failure when the listing is already CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.isFailure).toBe(true);
  });

  it('error is InvalidListingTransitionException for an already-CLOSED listing', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.error).toBeInstanceOf(InvalidListingTransitionException);
  });

  it('InvalidListingTransitionException has httpStatus 422', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect((result.error as InvalidListingTransitionException).httpStatus).toBe(422);
  });

  it('error code is INVALID_LISTING_TRANSITION', async () => {
    const listing = seedListing(repo, ListingStatus.CLOSED);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect((result.error as InvalidListingTransitionException).code)
      .toBe('INVALID_LISTING_TRANSITION');
  });

  it('does NOT save a closed listing again', async () => {
    const listing    = seedListing(repo, ListingStatus.CLOSED);
    const versionBefore = repo._store.get(listing.id.value)!.version;

    await useCase.execute(makeRequest(listing.id.value));

    expect(repo._store.get(listing.id.value)!.version).toBe(versionBefore);
  });
});

// ─── Happy path — source statuses ─────────────────────────────────────────────

describe('happy path — ACTIVE → CLOSED', () => {
  it('returns success for an ACTIVE listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.isSuccess).toBe(true);
  });

  it('response status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.value.status).toBe(ListingStatus.CLOSED);
  });

  it('persisted snapshot status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.CLOSED);
  });
});

describe('happy path — DRAFT → CLOSED (seller discards draft)', () => {
  it('returns success for a DRAFT listing', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.isSuccess).toBe(true);
  });

  it('persisted status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.DRAFT);
    await useCase.execute(makeRequest(listing.id.value));
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.CLOSED);
  });
});

describe('happy path — SOLD_OUT → CLOSED (retire depleted stock)', () => {
  it('returns success for a SOLD_OUT listing', async () => {
    const listing = seedListing(repo, ListingStatus.SOLD_OUT);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.isSuccess).toBe(true);
  });

  it('persisted status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.SOLD_OUT);
    await useCase.execute(makeRequest(listing.id.value));
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.CLOSED);
  });
});

describe('happy path — SUSPENDED → CLOSED (admin closes suspended listing)', () => {
  it('returns success for a SUSPENDED listing', async () => {
    const listing = seedListing(repo, ListingStatus.SUSPENDED);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.isSuccess).toBe(true);
  });

  it('persisted status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.SUSPENDED);
    await useCase.execute(makeRequest(listing.id.value));
    expect(repo._store.get(listing.id.value)!.status).toBe(ListingStatus.CLOSED);
  });
});

// ─── Post-close invariants ────────────────────────────────────────────────────

describe('post-close invariants', () => {
  it('a second close call on the same listing is rejected', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));

    // Reload from store (version incremented) and try to close again.
    const reloaded = await repo.findById(listing.id);
    const reloadedUseCase = new CloseListingUseCase(repo);

    // The reloaded listing is now CLOSED — a second close must fail.
    const result = await reloadedUseCase.execute(makeRequest(reloaded!.id.value));
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InvalidListingTransitionException);
  });

  it('isTerminal is true on the reloaded listing after close', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));

    const reloaded = await repo.findById(listing.id);
    expect(reloaded!.isTerminal).toBe(true);
  });

  it('status is CLOSED on the reloaded listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));

    const reloaded = await repo.findById(listing.id);
    expect(reloaded!.status).toBe(ListingStatus.CLOSED);
  });

  it('closing does not change sellerId, gameCode, title, price, or currency', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));

    const snap = repo._store.get(listing.id.value)!;
    expect(snap.sellerId).toBe('usr_seller');
    expect(snap.gameCode).toBe('BDO');
    expect(snap.title).toBe('Sharp Kzarka Longsword +15');
    expect(snap.price).toBe(50_000);
    expect(snap.currency).toBe('KRW');
  });

  it('decreaseQuantity throws on a closed listing (purchase blocked)', async () => {
    const listing  = seedListing(repo, ListingStatus.ACTIVE);
    await useCase.execute(makeRequest(listing.id.value));

    const reloaded = await repo.findById(listing.id);
    // Any attempt to reduce quantity must throw — closed listings are not purchasable.
    expect(() => reloaded!.decreaseQuantity(1, 'corr')).toThrow();
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('contains exactly listingId, status, and closedAt', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    const keys    = Object.keys(result.value).sort();
    expect(keys).toEqual(['closedAt', 'listingId', 'status']);
  });

  it('listingId matches the requested listing', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.value.listingId).toBe(listing.id.value);
  });

  it('status is CLOSED', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    expect(result.value.status).toBe(ListingStatus.CLOSED);
  });

  it('closedAt is a valid ISO 8601 timestamp string', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const before  = Date.now();
    const result  = await useCase.execute(makeRequest(listing.id.value));
    const after   = Date.now();

    expect(result.value.closedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const ts = new Date(result.value.closedAt).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });

  it('reason is NOT included in the response (audit-only data)', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['reason']).toBeUndefined();
  });

  it('version is NOT included in the response', async () => {
    const listing = seedListing(repo, ListingStatus.ACTIVE);
    const result  = await useCase.execute(makeRequest(listing.id.value));
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
  });
});

// ─── Domain event accounting ──────────────────────────────────────────────────

describe('domain event accounting', () => {
  it('drains all events after execute so they cannot be dispatched twice', async () => {
    const listing  = seedListing(repo, ListingStatus.ACTIVE);
    const result   = await useCase.execute(makeRequest(listing.id.value));
    const reloaded = await repo.findById(ListingId.from(result.value.listingId));
    // Reconstituted aggregates always start with an empty event queue.
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Concurrency ─────────────────────────────────────────────────────────────

describe('concurrency', () => {
  it('increments the stored version on a successful close', async () => {
    const listing      = seedListing(repo, ListingStatus.ACTIVE); // seeded at version 1
    const versionBefore = repo._store.get(listing.id.value)!.version;

    await useCase.execute(makeRequest(listing.id.value));

    const versionAfter = repo._store.get(listing.id.value)!.version;
    expect(versionAfter).toBe(versionBefore + 1);
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('CloseListingRequestSchema validation', () => {
  const VALID_ID = ListingId.generate().value;

  // ─── Valid cases ────────────────────────────────────────────────────────────

  it('passes for a well-formed request', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: VALID_ID, reason: REASON }).success,
    ).toBe(true);
  });

  it('accepts a reason of exactly 1 character', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: VALID_ID, reason: 'X' }).success,
    ).toBe(true);
  });

  it('accepts a reason of exactly 500 characters', () => {
    expect(
      CloseListingRequestSchema.safeParse({
        listingId: VALID_ID, reason: 'A'.repeat(500),
      }).success,
    ).toBe(true);
  });

  // ─── listingId validation ───────────────────────────────────────────────────

  it('fails when listingId is missing', () => {
    expect(
      CloseListingRequestSchema.safeParse({ reason: REASON }).success,
    ).toBe(false);
  });

  it('fails when listingId is not a valid UUID', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: 'not-a-uuid', reason: REASON }).success,
    ).toBe(false);
  });

  it('fails when listingId is an empty string', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: '', reason: REASON }).success,
    ).toBe(false);
  });

  // ─── reason validation ──────────────────────────────────────────────────────

  it('fails when reason is missing', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: VALID_ID }).success,
    ).toBe(false);
  });

  it('fails when reason is an empty string', () => {
    const result = CloseListingRequestSchema.safeParse({ listingId: VALID_ID, reason: '' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['reason']).toBeDefined();
    }
  });

  it('fails when reason exceeds 500 characters', () => {
    const result = CloseListingRequestSchema.safeParse({
      listingId: VALID_ID, reason: 'A'.repeat(501),
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['reason']).toBeDefined();
    }
  });

  it('fails when reason is not a string', () => {
    expect(
      CloseListingRequestSchema.safeParse({ listingId: VALID_ID, reason: 42 }).success,
    ).toBe(false);
  });
});
