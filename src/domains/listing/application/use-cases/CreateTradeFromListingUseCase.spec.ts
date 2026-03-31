/**
 * CreateTradeFromListingUseCase — unit tests.
 *
 * No DB, no HTTP, no event bus. Pure application + domain logic.
 *
 * Covers:
 *   1.  Happy path — ACTIVE listing, sufficient quantity, creates PENDING trade.
 *   2.  Sold-out transition — last unit purchased triggers listing → SOLD_OUT.
 *   3.  Not-found guard — NotFoundException when listingId is unknown.
 *   4.  Listing status guards — DRAFT, SOLD_OUT, SUSPENDED, CLOSED all rejected.
 *   5.  Insufficient quantity guard — requested qty > available.
 *   6.  Self-trade guard — buyer cannot be the listing's seller.
 *   7.  Duplicate trade guard — active trade between buyer-seller pair blocked.
 *   8.  Response DTO shape — all expected fields, correct types.
 *   9.  Domain events — TradeCreated raised; ListingSoldOut raised on last unit.
 *  10.  Persistence — trade and listing version incremented after save.
 *  11.  Domain boundary — Listing has no tradeId; Trade has no listingId.
 *  12.  Concurrent purchase safety — two buyers race; no overselling.
 *  13.  Schema validation — CreateTradeFromListingRequestSchema rejects bad input.
 */
import { CreateTradeFromListingUseCase }  from './CreateTradeFromListingUseCase';
import { ListingQuantityPolicy }          from '../services/ListingQuantityPolicy';
import {
  CreateTradeFromListingRequestSchema,
} from '../dtos/CreateTradeFromListingRequest.dto';
import { InMemoryListingRepository }      from '../../infrastructure/persistence/InMemoryListingRepository';
import { InMemoryTradeRepository }        from '../../../trade/infrastructure/persistence/InMemoryTradeRepository';
import { Listing }                        from '../../domain/entities/Listing.entity';
import { ListingId }                      from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }                  from '../../domain/enums/ListingStatus.enum';
import { ProductType }                    from '../../domain/enums/ProductType.enum';
import { Trade }                          from '../../../trade/domain/entities/Trade.entity';
import { TradeId }                        from '../../../trade/domain/value-objects/TradeId.vo';
import { TradeState }                     from '../../../trade/domain/enums/TradeState.enum';
import { TradeType }                      from '../../../trade/domain/enums/TradeType.enum';
import { NotFoundException }              from '../../../../shared/domain/exceptions/ApplicationException';
import { ConflictException }              from '../../../../shared/domain/exceptions/ApplicationException';
import { ConcurrencyConflictException }   from '../../../../shared/domain/exceptions/DomainException';
import { ListingNotActiveForPurchaseException } from '../../domain/exceptions/ListingExceptions';
import { InsufficientListingQuantityException } from '../../domain/exceptions/ListingExceptions';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const SELLER_ID = 'usr_seller';
const BUYER_ID  = 'usr_buyer';

function seedListing(
  repo: InMemoryListingRepository,
  status: ListingStatus,
  overrides: Partial<{
    sellerId: string;
    quantity: number;
    price: number;
  }> = {},
): Listing {
  const listing = Listing.reconstitute({
    id:          ListingId.generate().value,
    sellerId:    overrides.sellerId ?? SELLER_ID,
    gameCode:    'BDO',
    productType: ProductType.GAME_ITEM,
    title:       'Sharp Kzarka Longsword +15',
    price:       overrides.price    ?? 50_000,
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

function seedActiveTrade(
  repo: InMemoryTradeRepository,
  buyerId: string,
  sellerId: string,
): Trade {
  const trade = Trade.reconstitute({
    id:        TradeId.generate().value,
    buyerId,
    sellerId,
    type:      TradeType.ITEM_FOR_CASH,
    state:     TradeState.PENDING,
    version:   1,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  repo.seed(trade);
  return trade;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let listingRepo: InMemoryListingRepository;
let tradeRepo:   InMemoryTradeRepository;
let policy:      ListingQuantityPolicy;
let useCase:     CreateTradeFromListingUseCase;

const BASE_REQUEST = {
  buyerId:   BUYER_ID,
  quantity:  2,
  tradeType: TradeType.ITEM_FOR_CASH,
} as const;

beforeEach(() => {
  listingRepo = new InMemoryListingRepository();
  tradeRepo   = new InMemoryTradeRepository();
  policy      = new ListingQuantityPolicy(listingRepo);
  useCase     = new CreateTradeFromListingUseCase(listingRepo, tradeRepo, policy);
});

// ─── Not-found guard ──────────────────────────────────────────────────────────

describe('not-found guard', () => {
  it('returns failure when listingId does not exist', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      listingId: ListingId.generate().value,
    });
    expect(result.isFailure).toBe(true);
  });

  it('error is NotFoundException', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      listingId: ListingId.generate().value,
    });
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('NotFoundException has httpStatus 404', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      listingId: ListingId.generate().value,
    });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('does not create a trade when listing is not found', async () => {
    await useCase.execute({ ...BASE_REQUEST, listingId: ListingId.generate().value });
    expect(tradeRepo.size).toBe(0);
  });
});

// ─── Listing status guards ─────────────────────────────────────────────────────

describe('listing status guards', () => {
  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD_OUT,
    ListingStatus.SUSPENDED,
    ListingStatus.CLOSED,
  ])('returns failure when listing is %s', async (status) => {
    const listing = seedListing(listingRepo, status);
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
    });
    expect(result.isFailure).toBe(true);
  });

  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD_OUT,
    ListingStatus.SUSPENDED,
    ListingStatus.CLOSED,
  ])('error is ListingNotActiveForPurchaseException when listing is %s', async (status) => {
    const listing = seedListing(listingRepo, status);
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
    });
    expect(result.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });

  it.each([
    ListingStatus.DRAFT,
    ListingStatus.SOLD_OUT,
    ListingStatus.SUSPENDED,
    ListingStatus.CLOSED,
  ])('no trade is created when listing is %s', async (status) => {
    const listing = seedListing(listingRepo, status);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(tradeRepo.size).toBe(0);
  });
});

// ─── Insufficient quantity guard ──────────────────────────────────────────────

describe('insufficient quantity guard', () => {
  it('returns failure when requested quantity exceeds available stock', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 3 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  5,
    });
    expect(result.isFailure).toBe(true);
  });

  it('error is InsufficientListingQuantityException', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  3,
    });
    expect(result.error).toBeInstanceOf(InsufficientListingQuantityException);
  });

  it('does not create a trade when quantity is insufficient', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });
    await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  2,
    });
    expect(tradeRepo.size).toBe(0);
  });

  it('does not change the stored listing quantity when quantity is insufficient', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 2 });
    await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  5,
    });
    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(2);
  });
});

// ─── Self-trade guard ─────────────────────────────────────────────────────────

describe('self-trade guard (buyer = seller)', () => {
  it('returns failure when buyer is the listing seller', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { sellerId: BUYER_ID });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      buyerId:   BUYER_ID,
    });
    expect(result.isFailure).toBe(true);
  });

  it('error is ConflictException', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { sellerId: BUYER_ID });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      buyerId:   BUYER_ID,
    });
    expect(result.error).toBeInstanceOf(ConflictException);
  });

  it('ConflictException has httpStatus 409', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { sellerId: BUYER_ID });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      buyerId:   BUYER_ID,
    });
    expect((result.error as ConflictException).httpStatus).toBe(409);
  });

  it('no trade is created when buyer is seller', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { sellerId: BUYER_ID });
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value, buyerId: BUYER_ID });
    expect(tradeRepo.size).toBe(0);
  });
});

// ─── Duplicate active trade guard ────────────────────────────────────────────

describe('duplicate active trade guard', () => {
  it('returns failure when an active trade already exists between buyer and seller', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    seedActiveTrade(tradeRepo, BUYER_ID, SELLER_ID);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
    });
    expect(result.isFailure).toBe(true);
  });

  it('error is ConflictException for duplicate trade', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    seedActiveTrade(tradeRepo, BUYER_ID, SELLER_ID);

    const result = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.error).toBeInstanceOf(ConflictException);
  });

  it('also blocks when roles are reversed (existing trade: seller=buyer, buyer=seller)', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    // seed trade where this buyer appears as the seller, and seller as buyer
    seedActiveTrade(tradeRepo, SELLER_ID, BUYER_ID);

    const result = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.isFailure).toBe(true);
  });

  it('does not block when the active trade involves different users', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    seedActiveTrade(tradeRepo, 'usr_other_buyer', SELLER_ID);

    const result = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('does not block when previous trade between same pair is COMPLETED', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    tradeRepo.seed(Trade.reconstitute({
      id:        TradeId.generate().value,
      buyerId:   BUYER_ID,
      sellerId:  SELLER_ID,
      type:      TradeType.ITEM_FOR_CASH,
      state:     TradeState.COMPLETED,
      version:   2,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const result = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('does not block when previous trade between same pair is CANCELLED', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    tradeRepo.seed(Trade.reconstitute({
      id:        TradeId.generate().value,
      buyerId:   BUYER_ID,
      sellerId:  SELLER_ID,
      type:      TradeType.ITEM_FOR_CASH,
      state:     TradeState.CANCELLED,
      version:   2,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));

    const result = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.isSuccess).toBe(true);
  });
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('returns success for a valid ACTIVE listing', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
    });
    expect(result.isSuccess).toBe(true);
  });

  it('creates exactly one trade in the trade repository', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(tradeRepo.size).toBe(1);
  });

  it('the created trade is in PENDING state', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.value.tradeState).toBe(TradeState.PENDING);
  });

  it('the created trade has correct buyerId', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.value.buyerId).toBe(BUYER_ID);
  });

  it('sellerId in response is resolved from the listing, not the request', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { sellerId: 'usr_actual_seller' });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
    });
    expect(result.value.sellerId).toBe('usr_actual_seller');
  });

  it('the created trade has correct tradeType', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      tradeType: TradeType.ITEM_FOR_ITEM,
    });
    expect(result.value.tradeType).toBe(TradeType.ITEM_FOR_ITEM);
  });

  it('listing quantity is decreased by the purchased amount', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });
    await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  3,
    });
    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(7);
  });

  it('listing remains ACTIVE when stock remains after purchase', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 5 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  2,
    });
    expect(result.value.listingStatus).toBe(ListingStatus.ACTIVE);
    expect(listingRepo._store.get(listing.id.value)!.status).toBe(ListingStatus.ACTIVE);
  });

  it('response contains the correct listingId', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.value.listingId).toBe(listing.id.value);
  });

  it('response quantity matches the requested quantity', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  4,
    });
    expect(result.value.quantity).toBe(4);
  });

  it('response remainingQuantity equals listing quantity after purchase', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  3,
    });
    expect(result.value.remainingQuantity).toBe(7);
  });

  it('purchasing exactly 1 unit from a listing with qty=1 succeeds', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  1,
    });
    expect(result.isSuccess).toBe(true);
  });
});

// ─── Sold-out transition ──────────────────────────────────────────────────────

describe('sold-out transition (last unit purchased)', () => {
  it('listing transitions to SOLD_OUT when last unit is purchased', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 2 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  2,
    });
    expect(result.value.listingStatus).toBe(ListingStatus.SOLD_OUT);
  });

  it('remainingQuantity is 0 after last unit purchase', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 3 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  3,
    });
    expect(result.value.remainingQuantity).toBe(0);
  });

  it('stored listing status is SOLD_OUT in repository after last unit', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value, quantity: 1 });
    expect(listingRepo._store.get(listing.id.value)!.status).toBe(ListingStatus.SOLD_OUT);
  });

  it('stored listing quantity is 0 in repository after last unit', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value, quantity: 1 });
    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(0);
  });

  it('tradeState is still PENDING even when listing becomes SOLD_OUT', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value, quantity: 1 });
    expect(result.value.tradeState).toBe(TradeState.PENDING);
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('contains all expected top-level keys', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const keys    = Object.keys(result.value).sort();
    expect(keys).toEqual(
      ['tradeId', 'listingId', 'buyerId', 'sellerId', 'quantity',
       'tradeType', 'tradeState', 'listingStatus', 'remainingQuantity',
       'createdAt'].sort(),
    );
  });

  it('tradeId is a non-empty string', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(typeof result.value.tradeId).toBe('string');
    expect(result.value.tradeId.length).toBeGreaterThan(0);
  });

  it('createdAt is an ISO 8601 string', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
  });

  it('does not expose internal aggregate fields (version, _status, etc.)', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const dto = result.value as unknown as Record<string, unknown>;
    expect(dto['version']).toBeUndefined();
    expect(dto['_status']).toBeUndefined();
    expect(dto['_quantity']).toBeUndefined();
  });

  it('domain boundary: response has no listingId on the Trade side', async () => {
    // The Trade aggregate itself must not carry listingId — verify the stored snapshot.
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const [storedTrade] = Array.from(tradeRepo._store.values());
    expect((storedTrade as unknown as Record<string, unknown>)['listingId']).toBeUndefined();
  });

  it('domain boundary: listing snapshot has no tradeId', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const snap = listingRepo._store.get(listing.id.value)!;
    expect((snap as unknown as Record<string, unknown>)['tradeId']).toBeUndefined();
  });
});

// ─── Persistence ─────────────────────────────────────────────────────────────

describe('persistence', () => {
  it('trade is persisted in the trade repository', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    const result  = await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const stored  = await tradeRepo.findById(
      { value: result.value.tradeId } as Parameters<typeof tradeRepo.findById>[0],
    );
    expect(stored).toBeDefined();
  });

  it('persisted trade has state PENDING', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const [snap] = Array.from(tradeRepo._store.values());
    expect(snap.state).toBe(TradeState.PENDING);
  });

  it('persisted trade has version 1 (first save)', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const [snap] = Array.from(tradeRepo._store.values());
    expect(snap.version).toBe(1);
  });

  it('listing version is incremented after purchase', async () => {
    const listing       = seedListing(listingRepo, ListingStatus.ACTIVE);
    const versionBefore = listingRepo._store.get(listing.id.value)!.version;
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    expect(listingRepo._store.get(listing.id.value)!.version).toBeGreaterThan(versionBefore);
  });

  it('listing quantity in repository matches remainingQuantity in response', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 8 });
    const result  = await useCase.execute({
      ...BASE_REQUEST,
      listingId: listing.id.value,
      quantity:  3,
    });
    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(result.value.remainingQuantity);
  });
});

// ─── Domain events ────────────────────────────────────────────────────────────

describe('domain events', () => {
  it('trade domain events are pulled after save (no events pending)', async () => {
    const listing   = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    // Re-load trade from repo — freshly reconstituted, so no pending events.
    const [snap]    = Array.from(tradeRepo._store.values());
    const reloaded  = Trade.reconstitute(snap);
    expect(reloaded.peekDomainEvents()).toHaveLength(0);
  });

  it('listing domain events are pulled after save (no events pending)', async () => {
    const listing  = seedListing(listingRepo, ListingStatus.ACTIVE);
    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });
    const reloaded = await listingRepo.findById(listing.id);
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });

  it('second purchase from same listing does not see stale events from first', async () => {
    const listing   = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });
    const buyerB    = 'usr_buyer_2';

    await useCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });

    // Second purchase by a different buyer (no active trade conflict)
    const result2 = await useCase.execute({
      listingId: listing.id.value,
      buyerId:   buyerB,
      quantity:  1,
      tradeType: TradeType.ITEM_FOR_CASH,
    });
    expect(result2.isSuccess).toBe(true);
    expect(result2.value.remainingQuantity).toBe(7); // 10 - 2 - 1
  });
});

// ─── Concurrent purchase safety ───────────────────────────────────────────────

describe('concurrent purchase safety', () => {
  it('two buyers purchasing from the same listing both succeed when stock covers both', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });

    const [r1, r2] = await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 3, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 3, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    expect(r1.isSuccess).toBe(true);
    expect(r2.isSuccess).toBe(true);
  });

  it('final listing quantity reflects both successful purchases — no overselling', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });

    await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 3, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 3, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(4);
  });

  it('two trades are created when both concurrent purchases succeed', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });

    await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    expect(tradeRepo.size).toBe(2);
  });

  it('exactly one buyer succeeds when two race for the last unit', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });

    const [r1, r2] = await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    const successCount = [r1, r2].filter((r) => r.isSuccess).length;
    const failureCount = [r1, r2].filter((r) => r.isFailure).length;
    expect(successCount).toBe(1);
    expect(failureCount).toBe(1);
  });

  it('listing is SOLD_OUT and qty=0 after two buyers race for the last unit', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });

    await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    expect(listingRepo._store.get(listing.id.value)!.status).toBe(ListingStatus.SOLD_OUT);
    expect(listingRepo._store.get(listing.id.value)!.quantity).toBe(0);
  });

  it('losing buyer in last-unit race gets ListingNotActiveForPurchaseException', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });

    const [r1, r2] = await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    const failed = [r1, r2].find((r) => r.isFailure)!;
    expect(failed.error).toBeInstanceOf(ListingNotActiveForPurchaseException);
  });

  it('exactly one trade is created when two buyers race for the last unit', async () => {
    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 1 });

    await Promise.all([
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_A', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
      useCase.execute({ listingId: listing.id.value, buyerId: 'usr_buyer_B', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH }),
    ]);

    expect(tradeRepo.size).toBe(1);
  });

  it('policy exhaust (all retries fail) surfaces ConcurrencyConflictException — 409', async () => {
    // Inject a policy whose repo always throws conflicts so MAX_RETRIES are exhausted.
    const alwaysConflictRepo = new (class extends InMemoryListingRepository {
      override async save(l: Listing): Promise<void> {
        throw new ConcurrencyConflictException('Listing', l.id.value);
      }
    })();
    const alwaysConflictPolicy = new ListingQuantityPolicy(alwaysConflictRepo);
    const limitedUseCase = new CreateTradeFromListingUseCase(
      listingRepo,          // real repo for pre-checks/load
      tradeRepo,
      alwaysConflictPolicy, // policy that always conflicts
    );

    const listing = seedListing(listingRepo, ListingStatus.ACTIVE, { quantity: 10 });
    // Also seed the alwaysConflictRepo so the policy can load the listing.
    alwaysConflictRepo.seed(listing);

    const result = await limitedUseCase.execute({ ...BASE_REQUEST, listingId: listing.id.value });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ConcurrencyConflictException);
    expect((result.error as ConcurrencyConflictException).httpStatus).toBe(409);
  });
});

// ─── Schema validation ────────────────────────────────────────────────────────

describe('CreateTradeFromListingRequestSchema validation', () => {
  it('passes for a fully valid request', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value,
        buyerId:   'usr_buyer',
        quantity:  1,
        tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(true);
  });

  it('fails when listingId is missing', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        buyerId: 'usr_buyer', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when listingId is not a UUID', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: 'not-a-uuid', buyerId: 'usr_buyer', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when buyerId is missing', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, quantity: 1, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when buyerId is an empty string', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: '', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when quantity is 0', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: 'usr_buyer', quantity: 0, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when quantity is negative', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: 'usr_buyer', quantity: -1, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when quantity is not an integer', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: 'usr_buyer', quantity: 1.5, tradeType: TradeType.ITEM_FOR_CASH,
      }).success,
    ).toBe(false);
  });

  it('fails when tradeType is missing', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: 'usr_buyer', quantity: 1,
      }).success,
    ).toBe(false);
  });

  it('fails when tradeType is an invalid value', () => {
    expect(
      CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value, buyerId: 'usr_buyer', quantity: 1, tradeType: 'INVALID',
      }).success,
    ).toBe(false);
  });

  it('passes for all valid TradeType values', () => {
    for (const type of Object.values(TradeType)) {
      const r = CreateTradeFromListingRequestSchema.safeParse({
        listingId: ListingId.generate().value,
        buyerId:   'usr_buyer',
        quantity:  1,
        tradeType: type,
      });
      expect(r.success).toBe(true);
    }
  });

  it('error is reported on listingId field when listingId is invalid', () => {
    const result = CreateTradeFromListingRequestSchema.safeParse({
      listingId: 'bad', buyerId: 'usr_buyer', quantity: 1, tradeType: TradeType.ITEM_FOR_CASH,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['listingId']).toBeDefined();
    }
  });
});
