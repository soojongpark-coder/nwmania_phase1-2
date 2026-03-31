import { Result }      from '../../../../shared/domain/result/Result';
import { Listing }     from '../../domain/entities/Listing.entity';
import { ProductType } from '../../domain/enums/ProductType.enum';
import { TradeType }   from '../../../trade/domain/enums/TradeType.enum';
import {
  ProductTypeNotTradableException,
  OrderQuantityExceededException,
  IncompatibleTradeTypeException,
} from '../../domain/exceptions/OrderPolicyExceptions';
import { IOrderPolicy, OrderRequest } from './IOrderPolicy';

/**
 * BasicOrderPolicy — the default implementation of `IOrderPolicy`.
 *
 * ─── Constraints enforced ─────────────────────────────────────────────────────
 *
 *   1. **Non-tradable product types** — product types in `_nonTradableTypes`
 *      are completely blocked. Default: empty set (all types are tradable).
 *      Configure at construction time for regulatory or operational restrictions.
 *
 *   2. **Per-order quantity cap** — a single order may not exceed
 *      `_maxQuantityPerOrder` units. Default: `MAX_QUANTITY_PER_ORDER` (10).
 *      Prevents bulk-buying that would drain inventory in one transaction.
 *
 *   3. **Cash-only product types** — product types in `_cashOnlyTypes` may
 *      only be traded with `TradeType.ITEM_FOR_CASH`. Default: `GAME_ACCOUNT`
 *      and `VOUCHER`.
 *
 *      Rationale:
 *        GAME_ACCOUNT — full account transfers must involve a monetary payment;
 *          item-for-item account swaps are unsupported and create fraud risk.
 *        VOUCHER — redemption codes are digital goods with a fixed face value;
 *          trading them for in-game items creates uncontrolled value loops.
 *
 * ─── Extensibility ────────────────────────────────────────────────────────────
 *
 *   All three constraints are injectable via the constructor. Overriding them
 *   covers the main customisation points without subclassing:
 *
 *   ```typescript
 *   // Flash-sale policy: tighter per-order cap
 *   const flashSalePolicy = new BasicOrderPolicy(2);
 *
 *   // Restrict GAME_CURRENCY from trading entirely
 *   const restrictedPolicy = new BasicOrderPolicy(
 *     10,
 *     new Set([ProductType.GAME_CURRENCY]),
 *   );
 *
 *   // Allow GAME_ACCOUNT to be traded with ITEM_FOR_ITEM as well
 *   const relaxedPolicy = new BasicOrderPolicy(
 *     10,
 *     new Set(),
 *     new Set([ProductType.VOUCHER]),  // only VOUCHER remains cash-only
 *   );
 *   ```
 *
 * ─── Validation order ─────────────────────────────────────────────────────────
 *
 *   `validateOrder` applies checks top-down and short-circuits on the first
 *   failure:
 *
 *     1. ProductTypeNotTradableException  — product type completely blocked
 *     2. OrderQuantityExceededException   — quantity over the cap
 *     3. IncompatibleTradeTypeException   — trade modality not allowed
 *
 *   This order is chosen so the most fundamental rejection (product blocked)
 *   surfaces before per-order details (quantity, trade type).
 *
 * @example
 * const policy = new BasicOrderPolicy();
 *
 * if (!policy.isTradable(listing)) {
 *   return Result.fail(new ProductTypeNotTradableException(listing.id.value, listing.productType));
 * }
 *
 * const check = policy.validateOrder(listing, { quantity: 2, tradeType: TradeType.ITEM_FOR_CASH });
 * if (check.isFailure) return Result.fail(check.error);
 */
export class BasicOrderPolicy implements IOrderPolicy {
  /**
   * Default maximum units a buyer may purchase in a single order.
   *
   * Set to 10 to prevent bulk-drain of limited inventory while still allowing
   * multi-unit purchases for stackable items (game currency, materials).
   */
  static readonly MAX_QUANTITY_PER_ORDER = 10;

  /**
   * Product types restricted to `ITEM_FOR_CASH` only.
   *
   *   GAME_ACCOUNT  — monetary purchase only; no item-for-item account swaps.
   *   VOUCHER       — fixed face-value digital good; cash-only to prevent
   *                   uncontrolled value loops with in-game items.
   */
  static readonly CASH_ONLY_PRODUCT_TYPES: ReadonlySet<ProductType> = new Set([
    ProductType.GAME_ACCOUNT,
    ProductType.VOUCHER,
  ]);

  /**
   * Product types that are completely blocked from trading.
   *
   * Empty by default — all types are tradable out of the box.
   * Populate this set (via the constructor) when regulatory or operational
   * constraints require blocking specific categories.
   */
  static readonly NON_TRADABLE_PRODUCT_TYPES: ReadonlySet<ProductType> =
    new Set<ProductType>();

  // ─── Private configuration ─────────────────────────────────────────────────

  private readonly _maxQuantityPerOrder: number;
  private readonly _nonTradableTypes:    ReadonlySet<ProductType>;
  private readonly _cashOnlyTypes:       ReadonlySet<ProductType>;

  /**
   * @param maxQuantityPerOrder
   *   Maximum units per order. Defaults to `MAX_QUANTITY_PER_ORDER` (10).
   *
   * @param nonTradableTypes
   *   Product types that are completely blocked.
   *   Defaults to `NON_TRADABLE_PRODUCT_TYPES` (empty set).
   *
   * @param cashOnlyTypes
   *   Product types restricted to `ITEM_FOR_CASH`.
   *   Defaults to `CASH_ONLY_PRODUCT_TYPES` (GAME_ACCOUNT, VOUCHER).
   */
  constructor(
    maxQuantityPerOrder: number                   = BasicOrderPolicy.MAX_QUANTITY_PER_ORDER,
    nonTradableTypes:    ReadonlySet<ProductType>  = BasicOrderPolicy.NON_TRADABLE_PRODUCT_TYPES,
    cashOnlyTypes:       ReadonlySet<ProductType>  = BasicOrderPolicy.CASH_ONLY_PRODUCT_TYPES,
  ) {
    this._maxQuantityPerOrder = maxQuantityPerOrder;
    this._nonTradableTypes    = nonTradableTypes;
    this._cashOnlyTypes       = cashOnlyTypes;
  }

  // ─── IOrderPolicy ──────────────────────────────────────────────────────────

  /**
   * Returns `true` when the listing's product type is NOT on the blocked list.
   *
   * Status eligibility (ACTIVE vs SOLD_OUT) is the caller's responsibility and
   * is checked by `CreateTradeFromListingUseCase` before this policy is invoked.
   */
  isTradable(listing: Listing): boolean {
    return !this._nonTradableTypes.has(listing.productType);
  }

  /**
   * Validates the purchase request against all configured order constraints.
   *
   * Returns `Result.void()` on success, or a `Result.fail(error)` carrying one
   * of `ProductTypeNotTradableException`, `OrderQuantityExceededException`, or
   * `IncompatibleTradeTypeException`.
   *
   * Checks are applied in order — first failure short-circuits the rest.
   */
  validateOrder(listing: Listing, request: OrderRequest): Result<void> {
    // ── 1. Product type gate ──────────────────────────────────────────────────
    if (!this.isTradable(listing)) {
      return Result.fail(
        new ProductTypeNotTradableException(listing.id.value, listing.productType),
      );
    }

    // ── 2. Per-order quantity cap ─────────────────────────────────────────────
    if (request.quantity > this._maxQuantityPerOrder) {
      return Result.fail(
        new OrderQuantityExceededException(
          listing.id.value,
          request.quantity,
          this._maxQuantityPerOrder,
        ),
      );
    }

    // ── 3. TradeType compatibility ────────────────────────────────────────────
    if (
      this._cashOnlyTypes.has(listing.productType) &&
      request.tradeType !== TradeType.ITEM_FOR_CASH
    ) {
      return Result.fail(
        new IncompatibleTradeTypeException(
          listing.id.value,
          listing.productType,
          request.tradeType,
          [TradeType.ITEM_FOR_CASH],
        ),
      );
    }

    return Result.void();
  }

  // ─── Accessors ─────────────────────────────────────────────────────────────

  /** Configured per-order quantity cap. */
  get maxQuantityPerOrder(): number {
    return this._maxQuantityPerOrder;
  }

  /** The set of product types blocked from trading in this policy instance. */
  get nonTradableTypes(): ReadonlySet<ProductType> {
    return this._nonTradableTypes;
  }

  /** The set of product types restricted to ITEM_FOR_CASH in this policy instance. */
  get cashOnlyTypes(): ReadonlySet<ProductType> {
    return this._cashOnlyTypes;
  }
}
