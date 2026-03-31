import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { ProductType }     from '../enums/ProductType.enum';
import { TradeType }       from '../../../trade/domain/enums/TradeType.enum';

/**
 * Order-policy domain exceptions.
 *
 * Raised by `IOrderPolicy.validateOrder()` when a purchase request violates a
 * business constraint that is independent of listing lifecycle state.
 *
 * All three extend `DomainException` (HTTP 422) so the global error handler
 * maps them without any controller logic.
 *
 * ─── Exception hierarchy ──────────────────────────────────────────────────────
 *
 *   ProductTypeNotTradableException — product type is completely blocked
 *   OrderQuantityExceededException  — requested quantity > per-order cap
 *   IncompatibleTradeTypeException  — trade modality not allowed for this product
 *
 * ─── Why these live in the domain layer ───────────────────────────────────────
 *
 *   These represent violations of platform business rules about what can be
 *   traded and under what terms — pure domain concerns with no infrastructure
 *   dependency. They are raised by the application-layer policy service but
 *   describe domain-invariant failures, so they belong alongside other listing
 *   domain exceptions.
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a listing's `productType` is on the platform's blocked list and
 * may not be traded under any circumstances.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * @example
 * throw new ProductTypeNotTradableException('lst_abc', ProductType.GAME_CURRENCY);
 * // → { code: 'PRODUCT_TYPE_NOT_TRADABLE', httpStatus: 422,
 * //     message: 'Listing "lst_abc" has product type GAME_CURRENCY …' }
 */
export class ProductTypeNotTradableException extends DomainException {
  readonly code = 'PRODUCT_TYPE_NOT_TRADABLE';

  /** The product type that caused the rejection. */
  readonly productType: ProductType;

  constructor(listingId: string, productType: ProductType) {
    super(
      `Listing "${listingId}" has product type ${productType} which is not ` +
        `eligible for trading on this platform.`,
    );
    this.productType = productType;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the requested purchase quantity exceeds the per-order cap
 * configured in the active `IOrderPolicy`.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * The caller should display `limit` to the buyer so they can adjust.
 *
 * @example
 * throw new OrderQuantityExceededException('lst_abc', 15, 10);
 * // → { code: 'ORDER_QUANTITY_EXCEEDED', httpStatus: 422,
 * //     message: 'Order for listing "lst_abc" exceeds …' }
 */
export class OrderQuantityExceededException extends DomainException {
  readonly code = 'ORDER_QUANTITY_EXCEEDED';

  /** The quantity the buyer tried to purchase. */
  readonly requested: number;

  /** The maximum quantity allowed per order. */
  readonly limit: number;

  constructor(listingId: string, requested: number, limit: number) {
    super(
      `Order for listing "${listingId}" exceeds the per-order quantity limit: ` +
        `requested ${requested}, limit is ${limit}.`,
    );
    this.requested = requested;
    this.limit     = limit;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the buyer requests a `TradeType` that is incompatible with the
 * listing's `productType`.
 *
 * Example: `GAME_ACCOUNT` listings may only be traded for cash; requesting
 * `ITEM_FOR_ITEM` is rejected because account swaps are not supported.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * `allowedTradeTypes` is included in the payload so the caller can surface the
 * valid options to the buyer without hard-coding them in the HTTP layer.
 *
 * @example
 * throw new IncompatibleTradeTypeException(
 *   'lst_abc',
 *   ProductType.GAME_ACCOUNT,
 *   TradeType.ITEM_FOR_ITEM,
 *   [TradeType.ITEM_FOR_CASH],
 * );
 * // → { code: 'INCOMPATIBLE_TRADE_TYPE', httpStatus: 422,
 * //     message: 'Listing "lst_abc" with product type GAME_ACCOUNT …' }
 */
export class IncompatibleTradeTypeException extends DomainException {
  readonly code = 'INCOMPATIBLE_TRADE_TYPE';

  /** The listing's product type that imposes the restriction. */
  readonly productType: ProductType;

  /** The trade type the buyer requested. */
  readonly requestedTradeType: TradeType;

  /** The trade types the policy permits for this product type. */
  readonly allowedTradeTypes: readonly TradeType[];

  constructor(
    listingId:          string,
    productType:        ProductType,
    requestedTradeType: TradeType,
    allowedTradeTypes:  readonly TradeType[],
  ) {
    super(
      `Listing "${listingId}" with product type ${productType} does not support ` +
        `trade type ${requestedTradeType}. ` +
        `Allowed trade type(s): ${allowedTradeTypes.join(', ')}.`,
    );
    this.productType        = productType;
    this.requestedTradeType = requestedTradeType;
    this.allowedTradeTypes  = allowedTradeTypes;
  }
}
