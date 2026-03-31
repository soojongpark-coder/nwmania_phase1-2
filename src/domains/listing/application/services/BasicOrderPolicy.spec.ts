/**
 * BasicOrderPolicy — unit tests.
 *
 * ─── What is being tested ──────────────────────────────────────────────────────
 *
 *   The policy is stateless and performs no I/O, so all tests are deterministic
 *   and require no test doubles — only the `Listing` aggregate and a few
 *   test-helper fixtures.
 *
 *   Groups:
 *     1.  Static constants               — MAX_QUANTITY_PER_ORDER value;
 *                                          CASH_ONLY_PRODUCT_TYPES membership;
 *                                          NON_TRADABLE_PRODUCT_TYPES is empty.
 *     2.  Accessors                      — runtime values reflect constructor args.
 *     3.  isTradable — default config    — all four ProductTypes return true.
 *     4.  isTradable — custom blocked    — injected nonTradableTypes respected.
 *     5.  validateOrder — happy paths    — ok for compatible type + qty.
 *     6.  validateOrder — quantity cap   — at-limit passes; over-limit fails.
 *     7.  validateOrder — TradeType gate — cash-only types reject non-cash.
 *     8.  validateOrder — non-tradable   — completely blocked type returns
 *                                          ProductTypeNotTradableException.
 *     9.  Validation order               — non-tradable beats quantity;
 *                                          quantity beats trade type.
 *    10.  Exception shapes               — code, httpStatus, payload fields.
 *    11.  Custom injected configuration  — per-order cap; blocked types;
 *                                          cash-only overrides.
 *    12.  Interface contract             — BasicOrderPolicy satisfies IOrderPolicy.
 */

import { Listing, ListingSnapshot }  from '../../domain/entities/Listing.entity';
import { ListingStatus }             from '../../domain/enums/ListingStatus.enum';
import { ProductType }               from '../../domain/enums/ProductType.enum';
import { TradeType }                 from '../../../trade/domain/enums/TradeType.enum';
import {
  ProductTypeNotTradableException,
  OrderQuantityExceededException,
  IncompatibleTradeTypeException,
} from '../../domain/exceptions/OrderPolicyExceptions';
import { BasicOrderPolicy }  from './BasicOrderPolicy';
import { IOrderPolicy }      from './IOrderPolicy';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BASE_SNAPSHOT: ListingSnapshot = {
  id:          '550e8400-e29b-41d4-a716-446655440001',
  sellerId:    'seller-001',
  gameCode:    'BNS',
  productType: ProductType.GAME_ITEM,
  title:       'Test Item',
  price:       50_000,
  currency:    'KRW',
  quantity:    20,
  status:      ListingStatus.ACTIVE,
  version:     1,
  createdAt:   new Date('2026-04-01T12:00:00Z'),
  updatedAt:   new Date('2026-04-01T12:00:00Z'),
};

/**
 * Build a minimal Listing with optional overrides.
 * Uses reconstitute() so we can set any productType and status directly.
 */
function makeListing(overrides: Partial<ListingSnapshot> = {}): Listing {
  return Listing.reconstitute({ ...BASE_SNAPSHOT, ...overrides });
}

// ─── Shared default policy instance ───────────────────────────────────────────

const policy = new BasicOrderPolicy();

// ═════════════════════════════════════════════════════════════════════════════
// 1. Static constants
// ═════════════════════════════════════════════════════════════════════════════

describe('static constants', () => {
  describe('MAX_QUANTITY_PER_ORDER', () => {
    it('is exactly 10', () => {
      expect(BasicOrderPolicy.MAX_QUANTITY_PER_ORDER).toBe(10);
    });
  });

  describe('CASH_ONLY_PRODUCT_TYPES', () => {
    it('contains GAME_ACCOUNT', () => {
      expect(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES.has(ProductType.GAME_ACCOUNT)).toBe(true);
    });

    it('contains VOUCHER', () => {
      expect(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES.has(ProductType.VOUCHER)).toBe(true);
    });

    it('contains exactly 2 entries', () => {
      expect(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES.size).toBe(2);
    });

    it('does NOT contain GAME_ITEM', () => {
      expect(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES.has(ProductType.GAME_ITEM)).toBe(false);
    });

    it('does NOT contain GAME_CURRENCY', () => {
      expect(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES.has(ProductType.GAME_CURRENCY)).toBe(false);
    });
  });

  describe('NON_TRADABLE_PRODUCT_TYPES', () => {
    it('is empty by default — all product types are tradable out of the box', () => {
      expect(BasicOrderPolicy.NON_TRADABLE_PRODUCT_TYPES.size).toBe(0);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. Accessors
// ═════════════════════════════════════════════════════════════════════════════

describe('accessors', () => {
  it('maxQuantityPerOrder returns MAX_QUANTITY_PER_ORDER for a default-constructed policy', () => {
    expect(policy.maxQuantityPerOrder).toBe(BasicOrderPolicy.MAX_QUANTITY_PER_ORDER);
  });

  it('maxQuantityPerOrder returns the injected value when overridden', () => {
    const custom = new BasicOrderPolicy(3);
    expect(custom.maxQuantityPerOrder).toBe(3);
  });

  it('nonTradableTypes returns the default static set', () => {
    expect(policy.nonTradableTypes).toBe(BasicOrderPolicy.NON_TRADABLE_PRODUCT_TYPES);
  });

  it('nonTradableTypes returns the injected set', () => {
    const blocked = new Set([ProductType.GAME_CURRENCY]);
    const custom  = new BasicOrderPolicy(10, blocked);
    expect(custom.nonTradableTypes).toBe(blocked);
  });

  it('cashOnlyTypes returns the default static set', () => {
    expect(policy.cashOnlyTypes).toBe(BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES);
  });

  it('cashOnlyTypes returns the injected set', () => {
    const cashOnly = new Set([ProductType.GAME_ITEM]);
    const custom   = new BasicOrderPolicy(10, new Set(), cashOnly);
    expect(custom.cashOnlyTypes).toBe(cashOnly);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. isTradable — default configuration
// ═════════════════════════════════════════════════════════════════════════════

describe('isTradable() — default configuration', () => {
  it.each([
    ProductType.GAME_ITEM,
    ProductType.GAME_ACCOUNT,
    ProductType.GAME_CURRENCY,
    ProductType.VOUCHER,
  ])('returns true for %s', (productType) => {
    const listing = makeListing({ productType });
    expect(policy.isTradable(listing)).toBe(true);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. isTradable — custom non-tradable types injected
// ═════════════════════════════════════════════════════════════════════════════

describe('isTradable() — custom blocked types', () => {
  const restrictedPolicy = new BasicOrderPolicy(
    10,
    new Set([ProductType.GAME_CURRENCY]),
  );

  it('returns false for a blocked product type', () => {
    const listing = makeListing({ productType: ProductType.GAME_CURRENCY });
    expect(restrictedPolicy.isTradable(listing)).toBe(false);
  });

  it('returns true for a non-blocked product type', () => {
    const listing = makeListing({ productType: ProductType.GAME_ITEM });
    expect(restrictedPolicy.isTradable(listing)).toBe(true);
  });

  it('returns true for multiple non-blocked types', () => {
    for (const type of [ProductType.GAME_ITEM, ProductType.GAME_ACCOUNT, ProductType.VOUCHER]) {
      const listing = makeListing({ productType: type });
      expect(restrictedPolicy.isTradable(listing)).toBe(true);
    }
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 5. validateOrder — happy paths
// ═════════════════════════════════════════════════════════════════════════════

describe('validateOrder() — happy paths', () => {
  it('returns Result.ok for GAME_ITEM + ITEM_FOR_CASH + qty 1', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_ITEM }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for GAME_ITEM + ITEM_FOR_ITEM (items can be swapped)', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_ITEM }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for GAME_ITEM + MIXED', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_ITEM }),
      { quantity: 1, tradeType: TradeType.MIXED },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for GAME_CURRENCY + ITEM_FOR_CASH', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 5, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for GAME_CURRENCY + ITEM_FOR_ITEM', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for GAME_ACCOUNT + ITEM_FOR_CASH (cash-only, correct type)', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_ACCOUNT }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok for VOUCHER + ITEM_FOR_CASH (cash-only, correct type)', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.VOUCHER }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isSuccess).toBe(true);
  });

  it('returns Result.ok when quantity equals the per-order limit exactly', () => {
    const result = policy.validateOrder(
      makeListing({ productType: ProductType.GAME_ITEM }),
      { quantity: BasicOrderPolicy.MAX_QUANTITY_PER_ORDER, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isSuccess).toBe(true);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 6. validateOrder — per-order quantity cap
// ═════════════════════════════════════════════════════════════════════════════

describe('validateOrder() — per-order quantity cap', () => {
  const gameItemListing = makeListing({ productType: ProductType.GAME_ITEM });

  it('returns failure when quantity is MAX + 1', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: BasicOrderPolicy.MAX_QUANTITY_PER_ORDER + 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isFailure).toBe(true);
  });

  it('returns failure when quantity is far over the limit', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 999, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isFailure).toBe(true);
  });

  it('error is an instance of OrderQuantityExceededException', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 11, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.error).toBeInstanceOf(OrderQuantityExceededException);
  });

  it('exception carries the requested quantity', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 15, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect((result.error as OrderQuantityExceededException).requested).toBe(15);
  });

  it('exception carries the configured limit', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 15, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect((result.error as OrderQuantityExceededException).limit).toBe(
      BasicOrderPolicy.MAX_QUANTITY_PER_ORDER,
    );
  });

  it('exception message mentions the limit', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 15, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.error.message).toContain(String(BasicOrderPolicy.MAX_QUANTITY_PER_ORDER));
  });

  it('exception message mentions the requested quantity', () => {
    const result = policy.validateOrder(
      gameItemListing,
      { quantity: 15, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.error.message).toContain('15');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 7. validateOrder — TradeType compatibility (cash-only product types)
// ═════════════════════════════════════════════════════════════════════════════

describe('validateOrder() — TradeType gate for cash-only product types', () => {
  describe('GAME_ACCOUNT (cash-only)', () => {
    const accountListing = makeListing({ productType: ProductType.GAME_ACCOUNT });

    it('rejects ITEM_FOR_ITEM', () => {
      const result = policy.validateOrder(accountListing, { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM });
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(IncompatibleTradeTypeException);
    });

    it('rejects MIXED', () => {
      const result = policy.validateOrder(accountListing, { quantity: 1, tradeType: TradeType.MIXED });
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(IncompatibleTradeTypeException);
    });

    it('accepts ITEM_FOR_CASH', () => {
      const result = policy.validateOrder(accountListing, { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH });
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('VOUCHER (cash-only)', () => {
    const voucherListing = makeListing({ productType: ProductType.VOUCHER });

    it('rejects ITEM_FOR_ITEM', () => {
      const result = policy.validateOrder(voucherListing, { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM });
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(IncompatibleTradeTypeException);
    });

    it('rejects MIXED', () => {
      const result = policy.validateOrder(voucherListing, { quantity: 1, tradeType: TradeType.MIXED });
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(IncompatibleTradeTypeException);
    });

    it('accepts ITEM_FOR_CASH', () => {
      const result = policy.validateOrder(voucherListing, { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH });
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('GAME_ITEM (unrestricted)', () => {
    const itemListing = makeListing({ productType: ProductType.GAME_ITEM });

    it.each([TradeType.ITEM_FOR_CASH, TradeType.ITEM_FOR_ITEM, TradeType.MIXED])(
      'accepts %s',
      (tradeType) => {
        const result = policy.validateOrder(itemListing, { quantity: 1, tradeType });
        expect(result.isSuccess).toBe(true);
      },
    );
  });

  describe('GAME_CURRENCY (unrestricted)', () => {
    const currencyListing = makeListing({ productType: ProductType.GAME_CURRENCY });

    it.each([TradeType.ITEM_FOR_CASH, TradeType.ITEM_FOR_ITEM, TradeType.MIXED])(
      'accepts %s',
      (tradeType) => {
        const result = policy.validateOrder(currencyListing, { quantity: 1, tradeType });
        expect(result.isSuccess).toBe(true);
      },
    );
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 8. validateOrder — non-tradable product types
// ═════════════════════════════════════════════════════════════════════════════

describe('validateOrder() — non-tradable product types', () => {
  const blockedPolicy = new BasicOrderPolicy(
    10,
    new Set([ProductType.GAME_CURRENCY]),
  );

  it('returns failure for a blocked product type', () => {
    const result = blockedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.isFailure).toBe(true);
  });

  it('error is ProductTypeNotTradableException', () => {
    const result = blockedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.error).toBeInstanceOf(ProductTypeNotTradableException);
  });

  it('exception carries the blocked product type', () => {
    const result = blockedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect((result.error as ProductTypeNotTradableException).productType).toBe(
      ProductType.GAME_CURRENCY,
    );
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 9. Validation order (non-tradable > quantity > trade type)
// ═════════════════════════════════════════════════════════════════════════════

describe('validateOrder() — validation order', () => {
  const restrictedPolicy = new BasicOrderPolicy(
    3,
    new Set([ProductType.GAME_CURRENCY]),
    new Set([ProductType.GAME_ITEM]),
  );

  it('non-tradable type is reported even when quantity also exceeds the cap', () => {
    // quantity=999 would also fail, but the non-tradable check comes first
    const result = restrictedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 999, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(result.error).toBeInstanceOf(ProductTypeNotTradableException);
  });

  it('non-tradable type is reported even when trade type is also incompatible', () => {
    // trade type incompatibility would also fail, but non-tradable check comes first
    const result = restrictedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_CURRENCY }),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM },
    );
    expect(result.error).toBeInstanceOf(ProductTypeNotTradableException);
  });

  it('quantity exceeded is reported before trade type incompatibility', () => {
    // GAME_ITEM is cash-only in restrictedPolicy; quantity=5 > cap=3
    // → quantity error should surface, not trade type error
    const result = restrictedPolicy.validateOrder(
      makeListing({ productType: ProductType.GAME_ITEM }),
      { quantity: 5, tradeType: TradeType.ITEM_FOR_ITEM },
    );
    expect(result.error).toBeInstanceOf(OrderQuantityExceededException);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 10. Exception shapes (code, httpStatus, payload fields)
// ═════════════════════════════════════════════════════════════════════════════

describe('exception shapes', () => {
  const listingId = BASE_SNAPSHOT.id;

  describe('ProductTypeNotTradableException', () => {
    const err = new ProductTypeNotTradableException(listingId, ProductType.GAME_CURRENCY);

    it('has code PRODUCT_TYPE_NOT_TRADABLE', () => {
      expect(err.code).toBe('PRODUCT_TYPE_NOT_TRADABLE');
    });

    it('has httpStatus 422', () => {
      expect(err.httpStatus).toBe(422);
    });

    it('carries the product type', () => {
      expect(err.productType).toBe(ProductType.GAME_CURRENCY);
    });

    it('message mentions the product type', () => {
      expect(err.message).toContain('GAME_CURRENCY');
    });

    it('message mentions the listing id', () => {
      expect(err.message).toContain(listingId);
    });
  });

  describe('OrderQuantityExceededException', () => {
    const err = new OrderQuantityExceededException(listingId, 15, 10);

    it('has code ORDER_QUANTITY_EXCEEDED', () => {
      expect(err.code).toBe('ORDER_QUANTITY_EXCEEDED');
    });

    it('has httpStatus 422', () => {
      expect(err.httpStatus).toBe(422);
    });

    it('carries requested and limit', () => {
      expect(err.requested).toBe(15);
      expect(err.limit).toBe(10);
    });

    it('message mentions both values', () => {
      expect(err.message).toContain('15');
      expect(err.message).toContain('10');
    });
  });

  describe('IncompatibleTradeTypeException', () => {
    const err = new IncompatibleTradeTypeException(
      listingId,
      ProductType.GAME_ACCOUNT,
      TradeType.ITEM_FOR_ITEM,
      [TradeType.ITEM_FOR_CASH],
    );

    it('has code INCOMPATIBLE_TRADE_TYPE', () => {
      expect(err.code).toBe('INCOMPATIBLE_TRADE_TYPE');
    });

    it('has httpStatus 422', () => {
      expect(err.httpStatus).toBe(422);
    });

    it('carries productType', () => {
      expect(err.productType).toBe(ProductType.GAME_ACCOUNT);
    });

    it('carries requestedTradeType', () => {
      expect(err.requestedTradeType).toBe(TradeType.ITEM_FOR_ITEM);
    });

    it('carries allowedTradeTypes', () => {
      expect(err.allowedTradeTypes).toEqual([TradeType.ITEM_FOR_CASH]);
    });

    it('message mentions the product type', () => {
      expect(err.message).toContain('GAME_ACCOUNT');
    });

    it('message mentions the requested trade type', () => {
      expect(err.message).toContain('ITEM_FOR_ITEM');
    });

    it('message mentions the allowed trade type', () => {
      expect(err.message).toContain('ITEM_FOR_CASH');
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 11. Custom injected configuration
// ═════════════════════════════════════════════════════════════════════════════

describe('custom injected configuration', () => {
  describe('custom per-order cap', () => {
    const tightPolicy = new BasicOrderPolicy(3);

    it('rejects quantity = cap + 1', () => {
      const result = tightPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ITEM }),
        { quantity: 4, tradeType: TradeType.ITEM_FOR_CASH },
      );
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(OrderQuantityExceededException);
    });

    it('accepts quantity = cap exactly', () => {
      const result = tightPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ITEM }),
        { quantity: 3, tradeType: TradeType.ITEM_FOR_CASH },
      );
      expect(result.isSuccess).toBe(true);
    });

    it('exception limit field reflects the custom cap', () => {
      const result = tightPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ITEM }),
        { quantity: 4, tradeType: TradeType.ITEM_FOR_CASH },
      );
      expect((result.error as OrderQuantityExceededException).limit).toBe(3);
    });
  });

  describe('custom non-tradable types', () => {
    const blockedPolicy = new BasicOrderPolicy(10, new Set([ProductType.GAME_CURRENCY]));

    it('blocks the specified type via validateOrder', () => {
      const result = blockedPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_CURRENCY }),
        { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
      );
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(ProductTypeNotTradableException);
    });

    it('allows other types', () => {
      const result = blockedPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ITEM }),
        { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
      );
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('custom cash-only types', () => {
    // Override: only GAME_ITEM is cash-only; GAME_ACCOUNT is unrestricted
    const relaxedPolicy = new BasicOrderPolicy(
      10,
      new Set<ProductType>(),
      new Set([ProductType.GAME_ITEM]),
    );

    it('GAME_ITEM + ITEM_FOR_ITEM fails under custom cash-only config', () => {
      const result = relaxedPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ITEM }),
        { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM },
      );
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(IncompatibleTradeTypeException);
    });

    it('GAME_ACCOUNT + ITEM_FOR_ITEM succeeds under relaxed config', () => {
      const result = relaxedPolicy.validateOrder(
        makeListing({ productType: ProductType.GAME_ACCOUNT }),
        { quantity: 1, tradeType: TradeType.ITEM_FOR_ITEM },
      );
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('empty cash-only set (all trade types allowed for every product type)', () => {
    const openPolicy = new BasicOrderPolicy(
      10,
      new Set<ProductType>(),
      new Set<ProductType>(), // no cash-only restrictions at all
    );

    it.each([
      [ProductType.GAME_ACCOUNT,  TradeType.ITEM_FOR_ITEM],
      [ProductType.GAME_ACCOUNT,  TradeType.MIXED],
      [ProductType.VOUCHER,       TradeType.ITEM_FOR_ITEM],
      [ProductType.VOUCHER,       TradeType.MIXED],
    ])('%s + %s is accepted when no cash-only restrictions', (productType, tradeType) => {
      const result = openPolicy.validateOrder(
        makeListing({ productType }),
        { quantity: 1, tradeType },
      );
      expect(result.isSuccess).toBe(true);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 12. Interface contract
// ═════════════════════════════════════════════════════════════════════════════

describe('IOrderPolicy interface contract', () => {
  it('BasicOrderPolicy is assignable to IOrderPolicy at compile-time', () => {
    // This test has no runtime assertion — it serves as a TypeScript compile-time
    // check. If BasicOrderPolicy does not implement IOrderPolicy, this file
    // will fail to compile.
    const p: IOrderPolicy = new BasicOrderPolicy();
    expect(p).toBeDefined();
  });

  it('isTradable returns a boolean', () => {
    const result = policy.isTradable(makeListing());
    expect(typeof result).toBe('boolean');
  });

  it('validateOrder returns a Result', () => {
    const result = policy.validateOrder(
      makeListing(),
      { quantity: 1, tradeType: TradeType.ITEM_FOR_CASH },
    );
    expect(typeof result.isSuccess).toBe('boolean');
    expect(typeof result.isFailure).toBe('boolean');
  });
});
