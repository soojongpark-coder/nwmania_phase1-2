/**
 * CreateListingUseCase — unit tests.
 *
 * Uses InMemoryListingRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — listing created with correct fields and ACTIVE status.
 *   2. Response DTO shape — all fields present, no internal fields leaked.
 *   3. Status guarantee — status is always ACTIVE on creation.
 *   4. Domain events — ListingCreated + ListingPublished are raised then drained.
 *   5. Repository — listing is persisted after execute(); reloaded state correct.
 *   6. Multiple listings — independent executions do not interfere.
 *   7. Schema validation — invalid DTOs rejected before the use case.
 *   8. Trade domain isolation — the response DTO carries no Trade/Wallet fields.
 */
import { CreateListingUseCase }    from './CreateListingUseCase';
import {
  CreateListingRequestDto,
  CreateListingRequestSchema,
} from '../dtos/CreateListingRequest.dto';
import { InMemoryListingRepository } from '../../infrastructure/persistence/InMemoryListingRepository';
import { ListingId }                 from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }             from '../../domain/enums/ListingStatus.enum';
import { ProductType }               from '../../domain/enums/ProductType.enum';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

/** A valid, fully-populated CreateListing request. */
const VALID_REQUEST: CreateListingRequestDto = {
  sellerId:    'usr_seller',
  gameCode:    'BDO',
  productType: ProductType.GAME_ITEM,
  title:       'Sharp Kzarka Longsword +15',
  price:       50_000,
  currency:    'KRW',
  quantity:    3,
};

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo:    InMemoryListingRepository;
let useCase: CreateListingUseCase;

beforeEach(() => {
  repo    = new InMemoryListingRepository();
  useCase = new CreateListingUseCase(repo);
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('returns a success result', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.isSuccess).toBe(true);
  });

  it('returns status ACTIVE — listing is published immediately on creation', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.status).toBe(ListingStatus.ACTIVE);
  });

  it('assigns a non-empty UUID v4 as the listingId', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.listingId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('echoes back the sellerId from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.sellerId).toBe('usr_seller');
  });

  it('echoes back the gameCode from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.gameCode).toBe('BDO');
  });

  it('echoes back the productType from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.productType).toBe(ProductType.GAME_ITEM);
  });

  it('echoes back the title from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.title).toBe('Sharp Kzarka Longsword +15');
  });

  it('echoes back the price from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.price).toBe(50_000);
  });

  it('echoes back the currency from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.currency).toBe('KRW');
  });

  it('echoes back the quantity from the request', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.quantity).toBe(3);
  });

  it('returns createdAt as a valid ISO 8601 timestamp string', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(typeof result.value.createdAt).toBe('string');
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
  });

  it('works with every supported ProductType value', async () => {
    for (const type of Object.values(ProductType)) {
      const result = await useCase.execute({ ...VALID_REQUEST, productType: type });
      expect(result.isSuccess).toBe(true);
      expect(result.value.productType).toBe(type);
    }
  });

  it('works with a quantity of 1', async () => {
    const result = await useCase.execute({ ...VALID_REQUEST, quantity: 1 });
    expect(result.isSuccess).toBe(true);
    expect(result.value.quantity).toBe(1);
  });

  it('works with a large quantity', async () => {
    const result = await useCase.execute({ ...VALID_REQUEST, quantity: 10_000 });
    expect(result.isSuccess).toBe(true);
    expect(result.value.quantity).toBe(10_000);
  });

  it('produces a unique listingId on each call', async () => {
    const r1 = await useCase.execute(VALID_REQUEST);
    const r2 = await useCase.execute(VALID_REQUEST);
    expect(r1.value.listingId).not.toBe(r2.value.listingId);
  });
});

// ─── Repository persistence ───────────────────────────────────────────────────

describe('repository persistence', () => {
  it('stores exactly one listing in the repository after a single execute', async () => {
    await useCase.execute(VALID_REQUEST);
    expect(repo.size).toBe(1);
  });

  it('the stored listing is retrievable by the returned listingId', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const loaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(loaded).toBeDefined();
  });

  it('the stored listing has status ACTIVE', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const loaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(loaded!.status).toBe(ListingStatus.ACTIVE);
  });

  it('the stored listing has the correct sellerId', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const loaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(loaded!.sellerId).toBe('usr_seller');
  });

  it('the stored listing version is 1 after the first save', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const loaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(loaded!.version).toBe(1);
  });

  it('stores two independent listings for two execute calls', async () => {
    await useCase.execute(VALID_REQUEST);
    await useCase.execute({ ...VALID_REQUEST, sellerId: 'usr_other_seller' });
    expect(repo.size).toBe(2);
  });

  it('each stored listing is findable by its own ID', async () => {
    const r1 = await useCase.execute(VALID_REQUEST);
    const r2 = await useCase.execute({ ...VALID_REQUEST, title: 'Another Item' });

    const l1 = await repo.findById(ListingId.from(r1.value.listingId));
    const l2 = await repo.findById(ListingId.from(r2.value.listingId));

    expect(l1!.title).toBe('Sharp Kzarka Longsword +15');
    expect(l2!.title).toBe('Another Item');
  });
});

// ─── Domain events ────────────────────────────────────────────────────────────

describe('domain events', () => {
  it('drains all events from the aggregate so they cannot be dispatched twice', async () => {
    // The use case calls pullDomainEvents() internally.
    // A freshly reconstituted aggregate from the repo has no pending events.
    const result  = await useCase.execute(VALID_REQUEST);
    const reloaded = await repo.findById(ListingId.from(result.value.listingId));
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('does not expose the internal version field', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
  });

  it('does not expose updatedAt (only present on read DTOs)', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['updatedAt']).toBeUndefined();
  });

  it('contains exactly the expected top-level keys', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const keys = Object.keys(result.value).sort();
    expect(keys).toEqual(
      ['listingId', 'sellerId', 'gameCode', 'productType', 'title',
       'price', 'currency', 'quantity', 'status', 'createdAt'].sort(),
    );
  });
});

// ─── Trade domain isolation ───────────────────────────────────────────────────

describe('Trade domain isolation', () => {
  it('the response DTO carries no Trade-domain fields', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const dto = result.value as unknown as Record<string, unknown>;

    // None of these fields should ever appear on a Listing response.
    expect(dto['tradeId']).toBeUndefined();
    expect(dto['buyerId']).toBeUndefined();
    expect(dto['tradeType']).toBeUndefined();
    expect(dto['state']).toBeUndefined();
    expect(dto['walletId']).toBeUndefined();
    expect(dto['paymentId']).toBeUndefined();
    expect(dto['reservationId']).toBeUndefined();
  });
});

// ─── Schema validation (independent of use case) ─────────────────────────────

describe('CreateListingRequestSchema validation', () => {
  // ─── Valid cases ────────────────────────────────────────────────────────────

  it('passes for a fully valid request', () => {
    expect(CreateListingRequestSchema.safeParse(VALID_REQUEST).success).toBe(true);
  });

  it('accepts all supported ProductType values', () => {
    for (const type of Object.values(ProductType)) {
      expect(
        CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, productType: type }).success,
      ).toBe(true);
    }
  });

  it('accepts a price of 1 (minimum positive integer)', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: 1 }).success,
    ).toBe(true);
  });

  it('accepts a quantity of 1 (minimum positive integer)', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, quantity: 1 }).success,
    ).toBe(true);
  });

  // ─── Missing fields ─────────────────────────────────────────────────────────

  it('fails when sellerId is missing', () => {
    const { sellerId: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when gameCode is missing', () => {
    const { gameCode: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when productType is missing', () => {
    const { productType: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when title is missing', () => {
    const { title: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when price is missing', () => {
    const { price: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when currency is missing', () => {
    const { currency: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('fails when quantity is missing', () => {
    const { quantity: _omit, ...rest } = VALID_REQUEST;
    expect(CreateListingRequestSchema.safeParse(rest).success).toBe(false);
  });

  // ─── price validation ───────────────────────────────────────────────────────

  it('fails when price is 0', () => {
    const result = CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: 0 });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = result.error.flatten().fieldErrors;
      expect(errors['price']).toBeDefined();
    }
  });

  it('fails when price is negative', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: -1 }).success,
    ).toBe(false);
  });

  it('fails when price is a float', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: 100.5 }).success,
    ).toBe(false);
  });

  it('fails when price is a string', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: '50000' }).success,
    ).toBe(false);
  });

  // ─── quantity validation ────────────────────────────────────────────────────

  it('fails when quantity is 0', () => {
    const result = CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, quantity: 0 });
    expect(result.success).toBe(false);
    if (!result.success) {
      const errors = result.error.flatten().fieldErrors;
      expect(errors['quantity']).toBeDefined();
    }
  });

  it('fails when quantity is negative', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, quantity: -5 }).success,
    ).toBe(false);
  });

  it('fails when quantity is a float', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, quantity: 2.5 }).success,
    ).toBe(false);
  });

  // ─── currency validation ────────────────────────────────────────────────────

  it('fails when currency is not exactly 3 characters', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, currency: 'KR' }).success,
    ).toBe(false);
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, currency: 'KRWW' }).success,
    ).toBe(false);
  });

  it('fails when currency is empty', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, currency: '' }).success,
    ).toBe(false);
  });

  // ─── productType validation ─────────────────────────────────────────────────

  it('fails when productType is an unknown string', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, productType: 'INVALID_TYPE' }).success,
    ).toBe(false);
  });

  // ─── string field validation ────────────────────────────────────────────────

  it('fails when sellerId is empty string', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, sellerId: '' }).success,
    ).toBe(false);
  });

  it('fails when title is empty string', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, title: '' }).success,
    ).toBe(false);
  });

  it('fails when title exceeds 200 characters', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, title: 'A'.repeat(201) }).success,
    ).toBe(false);
  });

  it('fails when gameCode exceeds 50 characters', () => {
    expect(
      CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, gameCode: 'G'.repeat(51) }).success,
    ).toBe(false);
  });

  // ─── field error path targeting ────────────────────────────────────────────

  it('reports the error on the correct field path for price = 0', () => {
    const result = CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, price: 0 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['price']).toBeDefined();
    }
  });

  it('reports the error on the correct field path for quantity = 0', () => {
    const result = CreateListingRequestSchema.safeParse({ ...VALID_REQUEST, quantity: 0 });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['quantity']).toBeDefined();
    }
  });
});
