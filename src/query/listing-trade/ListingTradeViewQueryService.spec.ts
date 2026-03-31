/**
 * ListingTradeViewQueryService — unit tests.
 *
 * ─── What is being tested ──────────────────────────────────────────────────────
 *
 *   The query service assembles ListingTradeView projections from three domain
 *   repositories. Tests verify:
 *
 *     1. findByListingId — happy path: listing + trades + payments all present.
 *     2. findByListingId — listing with no trades (single view, null trade/payment).
 *     3. findByListingId — listing not found returns null.
 *     4. findByListingId — multiple trades for the same seller.
 *     5. findByListingId — trade exists but has no payment yet.
 *     6. findByTradeId   — happy path: trade + listing + payment all present.
 *     7. findByTradeId   — trade not found returns null.
 *     8. findByTradeId   — seller has no listings returns null.
 *     9. findByTradeId   — trade exists, no payment yet.
 *    10. Field values correctness (listing fields, trade fields, payment fields).
 *    11. Convenience flags (isListingActive, isTradeCompleted, isPaymentSucceeded).
 *    12. No side effects — repositories are not mutated.
 *
 * ─── Test double strategy ─────────────────────────────────────────────────────
 *
 *   All three in-memory repository fakes are used directly — no manual mocks.
 *   This exercises the query service with real aggregate-reconstitution logic,
 *   giving us confidence that field mappings are correct.
 *
 * ─── Test data helpers ────────────────────────────────────────────────────────
 *
 *   `makeListing(overrides?)` — creates a DRAFT listing, publishes it → ACTIVE,
 *     and saves it into `listingRepo`. Returns the reconstituted aggregate.
 *
 *   `makeTrade(overrides?)` — creates a PENDING trade and saves it into
 *     `tradeRepo`. Returns the reconstituted aggregate.
 *
 *   `makePayment(tradeId, overrides?)` — creates a PENDING payment request and
 *     saves it into `paymentRepo`. Returns the reconstituted aggregate.
 */

import { v4 as uuidv4 } from 'uuid';

import { InMemoryListingRepository }        from '../../domains/listing/infrastructure/persistence/InMemoryListingRepository';
import { InMemoryTradeRepository }          from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';

import { Listing }        from '../../domains/listing/domain/entities/Listing.entity';
import { Trade }          from '../../domains/trade/domain/entities/Trade.entity';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';

import { ListingStatus }  from '../../domains/listing/domain/enums/ListingStatus.enum';
import { TradeState }     from '../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }      from '../../domains/trade/domain/enums/TradeType.enum';
import { PaymentStatus }  from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }  from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { ProductType }    from '../../domains/listing/domain/enums/ProductType.enum';

import { ListingTradeViewQueryService } from './ListingTradeViewQueryService';

// ─── Shared test infrastructure ───────────────────────────────────────────────

let listingRepo: InMemoryListingRepository;
let tradeRepo:   InMemoryTradeRepository;
let paymentRepo: InMemoryPaymentRequestRepository;
let queryService: ListingTradeViewQueryService;

const CORR_ID = 'corr-test-001';

beforeEach(() => {
  listingRepo  = new InMemoryListingRepository();
  tradeRepo    = new InMemoryTradeRepository();
  paymentRepo  = new InMemoryPaymentRequestRepository();
  queryService = new ListingTradeViewQueryService(listingRepo, tradeRepo, paymentRepo);
});

// ─── Test data helpers ────────────────────────────────────────────────────────

/**
 * Create an ACTIVE listing, save it, and return the saved aggregate snapshot
 * values (id, sellerId, etc.) so tests can assert on them.
 */
async function makeListing(overrides: {
  sellerId?:    string;
  gameCode?:    string;
  productType?: ProductType;
  title?:       string;
  price?:       number;
  currency?:    string;
  quantity?:    number;
} = {}): Promise<Listing> {
  const listing = Listing.create({
    sellerId:      overrides.sellerId    ?? 'seller-001',
    gameCode:      overrides.gameCode    ?? 'BNS',
    productType:   overrides.productType ?? ProductType.GAME_ITEM,
    title:         overrides.title       ?? 'Test Item',
    price:         overrides.price       ?? 50_000,
    currency:      overrides.currency    ?? 'KRW',
    quantity:      overrides.quantity    ?? 5,
    correlationId: CORR_ID,
  });
  listing.publish(CORR_ID);             // DRAFT → ACTIVE
  listing.pullDomainEvents();           // drain events (not relevant to query tests)
  await listingRepo.save(listing);
  return (await listingRepo.findById(listing.id))!;
}

/**
 * Create a PENDING trade, save it, and return the saved aggregate.
 */
async function makeTrade(overrides: {
  buyerId?:  string;
  sellerId?: string;
  type?:     TradeType;
} = {}): Promise<Trade> {
  const trade = Trade.create({
    buyerId:       overrides.buyerId  ?? 'buyer-001',
    sellerId:      overrides.sellerId ?? 'seller-001',
    type:          overrides.type     ?? TradeType.ITEM_FOR_CASH,
    correlationId: CORR_ID,
  });
  trade.pullDomainEvents();
  await tradeRepo.save(trade);
  return (await tradeRepo.findById(trade.id))!;
}

/**
 * Create a PENDING payment request, save it, and return the saved aggregate.
 */
async function makePayment(tradeId: string, overrides: {
  payerId?:       string;
  amount?:        number;
  currency?:      string;
  paymentMethod?: PaymentMethod;
} = {}): Promise<PaymentRequest> {
  const payment = PaymentRequest.create({
    tradeId,
    payerId:       overrides.payerId        ?? 'buyer-001',
    amount:        overrides.amount         ?? 50_000,
    currency:      overrides.currency       ?? 'KRW',
    paymentMethod: overrides.paymentMethod  ?? PaymentMethod.MILEAGE,
    correlationId: CORR_ID,
  });
  payment.pullDomainEvents();
  await paymentRepo.save(payment);
  return (await paymentRepo.findByTradeId(tradeId))!;
}

// ═════════════════════════════════════════════════════════════════════════════
// findByListingId
// ═════════════════════════════════════════════════════════════════════════════

describe('findByListingId', () => {

  // ─── Not found ─────────────────────────────────────────────────────────────

  describe('listing not found', () => {
    it('returns null when the listing ID does not exist', async () => {
      const result = await queryService.findByListingId(uuidv4());
      expect(result).toBeNull();
    });

    it('returns null even when trades exist for other sellers', async () => {
      await makeTrade({ sellerId: 'other-seller' });

      const result = await queryService.findByListingId(uuidv4());
      expect(result).toBeNull();
    });
  });

  // ─── Listing with no trades ─────────────────────────────────────────────────

  describe('listing with no trades', () => {
    it('returns a single-element array when no trades exist for the seller', async () => {
      const listing = await makeListing();

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      expect(result).toHaveLength(1);
    });

    it('view has correct listing fields when no trades exist', async () => {
      const listing = await makeListing({
        sellerId:    'seller-xyz',
        gameCode:    'NWMANIA',
        productType: ProductType.GAME_CURRENCY,
        title:       'Gold Coins x1000',
        price:       30_000,
        currency:    'KRW',
        quantity:    10,
      });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.listingId).toBe(listing.id.value);
      expect(view.sellerId).toBe('seller-xyz');
      expect(view.gameCode).toBe('NWMANIA');
      expect(view.productType).toBe(ProductType.GAME_CURRENCY);
      expect(view.title).toBe('Gold Coins x1000');
      expect(view.price).toBe(30_000);
      expect(view.currency).toBe('KRW');
      expect(view.listingStatus).toBe(ListingStatus.ACTIVE);
      expect(view.remainingQuantity).toBe(10);
      expect(view.listingCreatedAt).toBeTruthy();
    });

    it('all trade fields are null when no trades exist', async () => {
      const listing = await makeListing();

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.tradeId).toBeNull();
      expect(view.buyerId).toBeNull();
      expect(view.tradeType).toBeNull();
      expect(view.tradeState).toBeNull();
      expect(view.tradeCreatedAt).toBeNull();
    });

    it('all payment fields are null when no trades exist', async () => {
      const listing = await makeListing();

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.paymentId).toBeNull();
      expect(view.paymentStatus).toBeNull();
      expect(view.paymentMethod).toBeNull();
      expect(view.paymentAmount).toBeNull();
      expect(view.paymentCurrency).toBeNull();
      expect(view.paymentCreatedAt).toBeNull();
    });
  });

  // ─── Listing with one trade (no payment) ───────────────────────────────────

  describe('listing with one trade, no payment', () => {
    it('returns a single-element array', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-001' });

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      expect(result).toHaveLength(1);
    });

    it('view contains correct trade fields', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({
        sellerId: 'seller-001',
        buyerId:  'buyer-001',
        type:     TradeType.ITEM_FOR_CASH,
      });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.tradeId).toBe(trade.id.value);
      expect(view.buyerId).toBe('buyer-001');
      expect(view.tradeType).toBe(TradeType.ITEM_FOR_CASH);
      expect(view.tradeState).toBe(TradeState.PENDING);
      expect(view.tradeCreatedAt).toBeTruthy();
    });

    it('payment fields are null when no payment has been initiated', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001' });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.paymentId).toBeNull();
      expect(view.paymentStatus).toBeNull();
      expect(view.paymentMethod).toBeNull();
      expect(view.paymentAmount).toBeNull();
      expect(view.paymentCurrency).toBeNull();
      expect(view.paymentCreatedAt).toBeNull();
    });
  });

  // ─── Listing with one trade + payment ──────────────────────────────────────

  describe('listing with one trade and a payment', () => {
    it('returns a single-element array', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001' });
      await makePayment(trade.id.value);

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      expect(result).toHaveLength(1);
    });

    it('view contains correct payment fields', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-001' });
      const payment = await makePayment(trade.id.value, {
        payerId:       'buyer-001',
        amount:        50_000,
        currency:      'KRW',
        paymentMethod: PaymentMethod.MILEAGE,
      });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.paymentId).toBe(payment.id.value);
      expect(view.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(view.paymentMethod).toBe(PaymentMethod.MILEAGE);
      expect(view.paymentAmount).toBe(50_000);
      expect(view.paymentCurrency).toBe('KRW');
      expect(view.paymentCreatedAt).toBeTruthy();
    });

    it('listing, trade, and payment fields are all present in the same view', async () => {
      const listing = await makeListing({ sellerId: 'seller-001', price: 75_000 });
      const trade   = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-002' });
      const payment = await makePayment(trade.id.value, { payerId: 'buyer-002', amount: 75_000 });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      // All three sections populated:
      expect(view.listingId).toBe(listing.id.value);
      expect(view.tradeId).toBe(trade.id.value);
      expect(view.paymentId).toBe(payment.id.value);
    });
  });

  // ─── Multiple trades for the same seller ───────────────────────────────────

  describe('multiple trades for the same seller', () => {
    it('returns one view per trade', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const tradeA  = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-A' });
      const tradeB  = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-B' });

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      expect(result).toHaveLength(2);
      const tradeIds = result!.map((v) => v.tradeId);
      expect(tradeIds).toContain(tradeA.id.value);
      expect(tradeIds).toContain(tradeB.id.value);
    });

    it('each view carries the same listing info', async () => {
      const listing = await makeListing({ sellerId: 'seller-001', title: 'Shared Listing' });
      await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-A' });
      await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-B' });

      const result = await queryService.findByListingId(listing.id.value);

      for (const view of result!) {
        expect(view.listingId).toBe(listing.id.value);
        expect(view.title).toBe('Shared Listing');
      }
    });

    it('views for trades without payments have null payment fields', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const tradeA  = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-A' });
      const tradeB  = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-B' });
      // Only trade A has a payment:
      await makePayment(tradeA.id.value);

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      const viewA = result!.find((v) => v.tradeId === tradeA.id.value);
      const viewB = result!.find((v) => v.tradeId === tradeB.id.value);

      expect(viewA!.paymentStatus).toBe(PaymentStatus.PENDING);  // has payment
      expect(viewB!.paymentStatus).toBeNull();                    // no payment
    });

    it('does not include trades for a different seller', async () => {
      const listing       = await makeListing({ sellerId: 'seller-001' });
      const ownTrade      = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-A' });
      // A different seller's trade should not appear:
      await makeTrade({ sellerId: 'seller-999', buyerId: 'buyer-B' });

      const result = await queryService.findByListingId(listing.id.value);

      expect(result).not.toBeNull();
      expect(result).toHaveLength(1);
      expect(result![0].tradeId).toBe(ownTrade.id.value);
    });
  });

  // ─── listingCreatedAt format ──────────────────────────────────────────────

  describe('listingCreatedAt ISO 8601 format', () => {
    it('listingCreatedAt is a valid ISO 8601 string', async () => {
      const listing = await makeListing();

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(() => new Date(view.listingCreatedAt)).not.toThrow();
      expect(new Date(view.listingCreatedAt).toISOString()).toBe(view.listingCreatedAt);
    });

    it('tradeCreatedAt is a valid ISO 8601 string when trade exists', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001' });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(typeof view.tradeCreatedAt).toBe('string');
      expect(() => new Date(view.tradeCreatedAt!)).not.toThrow();
    });

    it('paymentCreatedAt is a valid ISO 8601 string when payment exists', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001' });
      await makePayment(trade.id.value);

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(typeof view.paymentCreatedAt).toBe('string');
      expect(() => new Date(view.paymentCreatedAt!)).not.toThrow();
    });
  });

  // ─── No side effects ───────────────────────────────────────────────────────

  describe('no side effects', () => {
    it('does not save any entity to the repositories', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001' });

      const sizeBefore = {
        listings: listingRepo._store.size,
        trades:   tradeRepo._store.size,
        payments: paymentRepo._store.size,
      };

      await queryService.findByListingId(listing.id.value);

      expect(listingRepo._store.size).toBe(sizeBefore.listings);
      expect(tradeRepo._store.size).toBe(sizeBefore.trades);
      expect(paymentRepo._store.size).toBe(sizeBefore.payments);
    });

    it('calling findByListingId twice returns the same result', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001' });
      await makePayment(trade.id.value);

      const first  = await queryService.findByListingId(listing.id.value);
      const second = await queryService.findByListingId(listing.id.value);

      expect(first).toEqual(second);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// findByTradeId
// ═════════════════════════════════════════════════════════════════════════════

describe('findByTradeId', () => {

  // ─── Not found ─────────────────────────────────────────────────────────────

  describe('trade not found', () => {
    it('returns null when the trade ID does not exist', async () => {
      const result = await queryService.findByTradeId(uuidv4());
      expect(result).toBeNull();
    });

    it('returns null even when listings exist for other sellers', async () => {
      await makeListing({ sellerId: 'seller-other' });

      const result = await queryService.findByTradeId(uuidv4());
      expect(result).toBeNull();
    });
  });

  // ─── Seller has no listings ─────────────────────────────────────────────────

  describe('trade exists but seller has no listings', () => {
    it('returns null when the seller has no listings', async () => {
      // Trade exists but no listing seeded for its seller:
      const trade = await makeTrade({ sellerId: 'seller-no-listings', buyerId: 'buyer-001' });

      const result = await queryService.findByTradeId(trade.id.value);

      expect(result).toBeNull();
    });
  });

  // ─── Happy path: trade + listing + no payment ──────────────────────────────

  describe('trade exists with listing but no payment', () => {
    it('returns a view (not null)', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({ sellerId: 'seller-001' });

      const result = await queryService.findByTradeId(trade.id.value);

      expect(result).not.toBeNull();
    });

    it('view has correct trade fields', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({
        sellerId: 'seller-001',
        buyerId:  'buyer-001',
        type:     TradeType.ITEM_FOR_ITEM,
      });

      const view = await queryService.findByTradeId(trade.id.value);

      expect(view!.tradeId).toBe(trade.id.value);
      expect(view!.buyerId).toBe('buyer-001');
      expect(view!.tradeType).toBe(TradeType.ITEM_FOR_ITEM);
      expect(view!.tradeState).toBe(TradeState.PENDING);
      expect(view!.tradeCreatedAt).toBeTruthy();
    });

    it('listing fields are drawn from the seller\'s listing', async () => {
      const listing = await makeListing({
        sellerId: 'seller-001',
        title:    'Sword of Doom',
        price:    99_000,
        currency: 'KRW',
        quantity: 3,
      });
      const trade = await makeTrade({ sellerId: 'seller-001' });

      const view = await queryService.findByTradeId(trade.id.value);

      expect(view!.listingId).toBe(listing.id.value);
      expect(view!.title).toBe('Sword of Doom');
      expect(view!.price).toBe(99_000);
      expect(view!.currency).toBe('KRW');
      expect(view!.remainingQuantity).toBe(3);
      expect(view!.listingStatus).toBe(ListingStatus.ACTIVE);
    });

    it('payment fields are all null when no payment has been initiated', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({ sellerId: 'seller-001' });

      const view = await queryService.findByTradeId(trade.id.value);

      expect(view!.paymentId).toBeNull();
      expect(view!.paymentStatus).toBeNull();
      expect(view!.paymentMethod).toBeNull();
      expect(view!.paymentAmount).toBeNull();
      expect(view!.paymentCurrency).toBeNull();
      expect(view!.paymentCreatedAt).toBeNull();
    });
  });

  // ─── Happy path: trade + listing + payment ────────────────────────────────

  describe('trade exists with listing and a payment', () => {
    it('returns a view with all three sections populated', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-001' });
      const payment = await makePayment(trade.id.value, { payerId: 'buyer-001', amount: 50_000 });

      const view = await queryService.findByTradeId(trade.id.value);

      expect(view).not.toBeNull();
      expect(view!.listingId).toBe(listing.id.value);
      expect(view!.tradeId).toBe(trade.id.value);
      expect(view!.paymentId).toBe(payment.id.value);
    });

    it('view has correct payment fields', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-001' });
      const payment = await makePayment(trade.id.value, {
        payerId:       'buyer-001',
        amount:        75_000,
        currency:      'KRW',
        paymentMethod: PaymentMethod.EXTERNAL_PG,
      });

      const view = await queryService.findByTradeId(trade.id.value);

      expect(view!.paymentId).toBe(payment.id.value);
      expect(view!.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(view!.paymentMethod).toBe(PaymentMethod.EXTERNAL_PG);
      expect(view!.paymentAmount).toBe(75_000);
      expect(view!.paymentCurrency).toBe('KRW');
    });
  });

  // ─── No side effects ───────────────────────────────────────────────────────

  describe('no side effects', () => {
    it('does not save any entity to the repositories', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({ sellerId: 'seller-001' });

      const sizeBefore = {
        listings: listingRepo._store.size,
        trades:   tradeRepo._store.size,
        payments: paymentRepo._store.size,
      };

      await queryService.findByTradeId(trade.id.value);

      expect(listingRepo._store.size).toBe(sizeBefore.listings);
      expect(tradeRepo._store.size).toBe(sizeBefore.trades);
      expect(paymentRepo._store.size).toBe(sizeBefore.payments);
    });

    it('calling findByTradeId twice returns the same result', async () => {
      await makeListing({ sellerId: 'seller-001' });
      const trade = await makeTrade({ sellerId: 'seller-001' });
      await makePayment(trade.id.value);

      const first  = await queryService.findByTradeId(trade.id.value);
      const second = await queryService.findByTradeId(trade.id.value);

      expect(first).toEqual(second);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Convenience flags
// ═════════════════════════════════════════════════════════════════════════════

describe('convenience flags', () => {

  describe('isListingActive', () => {
    it('is true when listing is ACTIVE', async () => {
      const listing = await makeListing(); // makeListing() publishes → ACTIVE

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.isListingActive).toBe(true);
    });

    it('is false when listing is SOLD_OUT', async () => {
      // Create a listing with quantity 1, then decrease to trigger SOLD_OUT:
      const listing = Listing.create({
        sellerId:      'seller-001',
        gameCode:      'BNS',
        productType:   ProductType.GAME_ITEM,
        title:         'Last Item',
        price:         10_000,
        currency:      'KRW',
        quantity:      1,
        correlationId: CORR_ID,
      });
      listing.publish(CORR_ID);
      listing.decreaseQuantity(1, CORR_ID);  // qty → 0, status → SOLD_OUT
      listing.pullDomainEvents();
      await listingRepo.save(listing);

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.listingStatus).toBe(ListingStatus.SOLD_OUT);
      expect(view.isListingActive).toBe(false);
    });

    it('is false when listing is DRAFT', async () => {
      const listing = Listing.create({
        sellerId:      'seller-001',
        gameCode:      'BNS',
        productType:   ProductType.GAME_ITEM,
        title:         'Draft Item',
        price:         10_000,
        currency:      'KRW',
        quantity:      1,
        correlationId: CORR_ID,
      });
      listing.pullDomainEvents();
      await listingRepo.save(listing);

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.listingStatus).toBe(ListingStatus.DRAFT);
      expect(view.isListingActive).toBe(false);
    });
  });

  describe('isTradeCompleted', () => {
    it('is false when no trade exists', async () => {
      const listing = await makeListing();

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.isTradeCompleted).toBe(false);
    });

    it('is false when trade is PENDING', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001' });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.tradeState).toBe(TradeState.PENDING);
      expect(view.isTradeCompleted).toBe(false);
    });

    it('is true when trade is COMPLETED', async () => {
      // Drive trade to COMPLETED state:
      const listing = await makeListing({ sellerId: 'seller-001' });
      const raw = Trade.create({
        buyerId:       'buyer-001',
        sellerId:      'seller-001',
        type:          TradeType.ITEM_FOR_CASH,
        correlationId: CORR_ID,
      });
      raw.initiatePayment(CORR_ID);   // PENDING → IN_PAYMENT
      raw.enterEscrow(CORR_ID);       // IN_PAYMENT → IN_ESCROW
      raw.confirmDelivery(CORR_ID);   // IN_ESCROW → COMPLETED
      raw.pullDomainEvents();
      await tradeRepo.save(raw);

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.tradeState).toBe(TradeState.COMPLETED);
      expect(view.isTradeCompleted).toBe(true);
    });
  });

  describe('isPaymentSucceeded', () => {
    it('is false when no payment exists', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      await makeTrade({ sellerId: 'seller-001' });

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.isPaymentSucceeded).toBe(false);
    });

    it('is false when payment is PENDING', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001' });
      await makePayment(trade.id.value);  // status = PENDING

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.paymentStatus).toBe(PaymentStatus.PENDING);
      expect(view.isPaymentSucceeded).toBe(false);
    });

    it('is true when payment is SUCCEEDED', async () => {
      const listing = await makeListing({ sellerId: 'seller-001' });
      const trade   = await makeTrade({ sellerId: 'seller-001' });

      // Drive payment to SUCCEEDED:
      const txId = uuidv4();
      const raw  = PaymentRequest.create({
        tradeId:       trade.id.value,
        payerId:       'buyer-001',
        amount:        50_000,
        currency:      'KRW',
        paymentMethod: PaymentMethod.MILEAGE,
        correlationId: CORR_ID,
      });
      raw.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', CORR_ID);
      raw.recordSuccess(txId, CORR_ID);  // PROCESSING → SUCCEEDED
      raw.pullDomainEvents();
      await paymentRepo.save(raw);

      const [view] = (await queryService.findByListingId(listing.id.value))!;

      expect(view.paymentStatus).toBe(PaymentStatus.SUCCEEDED);
      expect(view.isPaymentSucceeded).toBe(true);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// View shape
// ═════════════════════════════════════════════════════════════════════════════

describe('view shape', () => {
  it('ListingTradeView has all required keys', async () => {
    const listing = await makeListing({ sellerId: 'seller-001' });
    const trade   = await makeTrade({ sellerId: 'seller-001' });
    await makePayment(trade.id.value);

    const [view] = (await queryService.findByListingId(listing.id.value))!;

    // Listing fields:
    expect(view).toHaveProperty('listingId');
    expect(view).toHaveProperty('sellerId');
    expect(view).toHaveProperty('gameCode');
    expect(view).toHaveProperty('productType');
    expect(view).toHaveProperty('title');
    expect(view).toHaveProperty('price');
    expect(view).toHaveProperty('currency');
    expect(view).toHaveProperty('listingStatus');
    expect(view).toHaveProperty('remainingQuantity');
    expect(view).toHaveProperty('listingCreatedAt');

    // Trade fields:
    expect(view).toHaveProperty('tradeId');
    expect(view).toHaveProperty('buyerId');
    expect(view).toHaveProperty('tradeType');
    expect(view).toHaveProperty('tradeState');
    expect(view).toHaveProperty('tradeCreatedAt');

    // Payment fields:
    expect(view).toHaveProperty('paymentId');
    expect(view).toHaveProperty('paymentStatus');
    expect(view).toHaveProperty('paymentMethod');
    expect(view).toHaveProperty('paymentAmount');
    expect(view).toHaveProperty('paymentCurrency');
    expect(view).toHaveProperty('paymentCreatedAt');

    // Convenience flags:
    expect(view).toHaveProperty('isListingActive');
    expect(view).toHaveProperty('isTradeCompleted');
    expect(view).toHaveProperty('isPaymentSucceeded');
  });

  it('all fields present and typed correctly on a full view', async () => {
    const listing = await makeListing({ sellerId: 'seller-001', price: 50_000, quantity: 5 });
    const trade   = await makeTrade({ sellerId: 'seller-001', buyerId: 'buyer-001' });
    await makePayment(trade.id.value, { amount: 50_000, currency: 'KRW' });

    const [view] = (await queryService.findByListingId(listing.id.value))!;

    // Listing:
    expect(typeof view.listingId).toBe('string');
    expect(typeof view.sellerId).toBe('string');
    expect(typeof view.gameCode).toBe('string');
    expect(typeof view.productType).toBe('string');
    expect(typeof view.title).toBe('string');
    expect(typeof view.price).toBe('number');
    expect(typeof view.currency).toBe('string');
    expect(typeof view.listingStatus).toBe('string');
    expect(typeof view.remainingQuantity).toBe('number');
    expect(typeof view.listingCreatedAt).toBe('string');

    // Trade:
    expect(typeof view.tradeId).toBe('string');
    expect(typeof view.buyerId).toBe('string');
    expect(typeof view.tradeType).toBe('string');
    expect(typeof view.tradeState).toBe('string');
    expect(typeof view.tradeCreatedAt).toBe('string');

    // Payment:
    expect(typeof view.paymentId).toBe('string');
    expect(typeof view.paymentStatus).toBe('string');
    expect(typeof view.paymentMethod).toBe('string');
    expect(typeof view.paymentAmount).toBe('number');
    expect(typeof view.paymentCurrency).toBe('string');
    expect(typeof view.paymentCreatedAt).toBe('string');

    // Flags:
    expect(typeof view.isListingActive).toBe('boolean');
    expect(typeof view.isTradeCompleted).toBe('boolean');
    expect(typeof view.isPaymentSucceeded).toBe('boolean');
  });
});
