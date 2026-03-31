import { Result }      from '../../../../shared/domain/result/Result';
import { Listing }     from '../../domain/entities/Listing.entity';
import { TradeType }   from '../../../trade/domain/enums/TradeType.enum';

/**
 * The subset of a purchase request that an `IOrderPolicy` cares about.
 *
 * Kept separate from `CreateTradeFromListingRequestDto` so the policy has no
 * dependency on the HTTP boundary and can be called from any context (cron
 * jobs, admin tools, integration tests) without constructing a full request DTO.
 */
export interface OrderRequest {
  /** Number of units the buyer wishes to purchase. Must be ≥ 1. */
  readonly quantity:  number;

  /** The trade modality the buyer intends to use for payment / exchange. */
  readonly tradeType: TradeType;
}

/**
 * IOrderPolicy — application-layer policy that answers two questions:
 *
 *   1. **Tradability**  — Is this listing's product type eligible for trading
 *      on this platform at all, regardless of who the buyer is?
 *
 *   2. **Order constraints** — Does this specific purchase request satisfy the
 *      platform's per-order business rules (quantity cap, trade-type
 *      compatibility, etc.)?
 *
 * ─── Why a separate policy interface? ────────────────────────────────────────
 *
 *   These rules do not belong to the `Listing` aggregate (which only manages
 *   inventory and lifecycle state) or the `Trade` aggregate (which only manages
 *   payment flow). They are cross-cutting purchase constraints that belong in
 *   the application layer, explicitly injectable and testable in isolation.
 *
 * ─── Consuming use case ───────────────────────────────────────────────────────
 *
 *   `CreateTradeFromListingUseCase` calls both methods before creating a Trade:
 *
 *     // Step 2a: product type gate
 *     if (!policy.isTradable(listing)) → ProductTypeNotTradableException
 *
 *     // Step 2b: order constraints
 *     const check = policy.validateOrder(listing, { quantity, tradeType });
 *     if (check.isFailure) → forward the error
 *
 * ─── Implementing a custom policy ────────────────────────────────────────────
 *
 *   Inject a different implementation to vary constraints per seller tier,
 *   listing category, or region without touching the use case:
 *
 *   ```typescript
 *   class PremiumOrderPolicy implements IOrderPolicy {
 *     isTradable(listing) { return true; }
 *     validateOrder(listing, req) {
 *       if (req.quantity > 50) return Result.fail(new OrderQuantityExceededException(...));
 *       return Result.void();
 *     }
 *   }
 *   ```
 */
export interface IOrderPolicy {
  /**
   * Returns `true` when the listing's product type may be traded on this
   * platform under the current policy.
   *
   * This is a product-type-level gate checked independently of:
   *   - Listing status (active/sold-out) — checked separately by the use case.
   *   - Buyer identity                   — buyer checks are in the use case.
   *   - Requested quantity or trade type — checked by `validateOrder`.
   *
   * @param listing  The listing the buyer wants to purchase from.
   */
  isTradable(listing: Listing): boolean;

  /**
   * Validates that the specific purchase request satisfies all order-level
   * constraints configured in this policy.
   *
   * Checks are applied in this order so the most actionable error surfaces
   * first:
   *   1. Product type is tradable          → `ProductTypeNotTradableException`
   *   2. Quantity ≤ per-order cap          → `OrderQuantityExceededException`
   *   3. TradeType is compatible with type → `IncompatibleTradeTypeException`
   *
   * Returns `Result.void()` on success.
   *
   * @param listing  The listing the buyer wants to purchase from.
   * @param request  The quantity and trade type the buyer is requesting.
   */
  validateOrder(listing: Listing, request: OrderRequest): Result<void>;
}
