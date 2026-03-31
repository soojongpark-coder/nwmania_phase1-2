/**
 * ListingTradeView — flat read model for pilot/internal monitoring.
 *
 * Combines fields from three bounded contexts into a single projection:
 *   - Listing  (inventory management: status, price, quantity remaining)
 *   - Trade    (transaction lifecycle: state, buyer/seller, trade type)
 *   - Payment  (settlement status: status, method, amount)
 *
 * ─── Design constraints ───────────────────────────────────────────────────────
 *
 *   Read-only: every field is `readonly`. This interface is never mutated after
 *     construction inside `ListingTradeViewQueryService`.
 *
 *   No domain coupling: all enum fields are typed as `string` rather than
 *     importing domain enums. This keeps the query layer independent of the
 *     domain layer and serialisable directly to JSON without extra mapping.
 *     The actual string values are the enum member values as defined in each
 *     domain (e.g. `'ACTIVE'`, `'PENDING'`, `'SUCCEEDED'`).
 *
 *   Query-layer only: never pass a `ListingTradeView` into a domain service,
 *     use case, or repository. It must not cross back into the domain layer.
 *     It is suitable only for read endpoints, internal dashboards, and logs.
 *
 * ─── Null semantics ───────────────────────────────────────────────────────────
 *
 *   `trade*` fields are `null` when no trade has been created against this
 *     listing yet (e.g. the listing is in DRAFT or has never received a buyer).
 *
 *   `payment*` fields are `null` when no payment request has been initiated
 *     for the trade (e.g. the trade is PENDING and the buyer has not yet called
 *     initiatePayment).
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   Assemble via `ListingTradeViewQueryService`. The query service accepts
 *   domain repository interfaces and returns pre-projected views.
 *
 * @example
 * const views = await queryService.findByListingId('some-listing-uuid');
 * if (!views) return res.status(404).json({ error: 'Listing not found' });
 *
 * // views[0].listingStatus    === 'ACTIVE'
 * // views[0].tradeState       === 'PENDING' | null
 * // views[0].paymentStatus    === null          ← payment not yet initiated
 * // views[0].isListingActive  === true
 * // views[0].isTradeCompleted === false
 */
export interface ListingTradeView {
  // ─── Listing fields ─────────────────────────────────────────────────────────

  /** Listing identifier (UUID). */
  readonly listingId: string;

  /** User ID of the seller who owns this listing. */
  readonly sellerId: string;

  /** Game the listing belongs to (e.g. 'BNS', 'NWMANIA'). */
  readonly gameCode: string;

  /**
   * Product category this listing represents.
   * String value of `ProductType` enum (e.g. 'GAME_ITEM', 'GAME_CURRENCY').
   */
  readonly productType: string;

  /** Listing title as shown to buyers. */
  readonly title: string;

  /** Price in the smallest currency unit (e.g. ₩50,000 → 50000 for KRW). */
  readonly price: number;

  /** ISO 4217 currency code (e.g. 'KRW'). */
  readonly currency: string;

  /**
   * Current listing lifecycle status.
   * String value of `ListingStatus` enum: 'DRAFT' | 'ACTIVE' | 'SOLD_OUT' |
   * 'SUSPENDED' | 'CLOSED'.
   */
  readonly listingStatus: string;

  /**
   * Units still available for purchase after all completed purchases.
   * 0 when `listingStatus` is 'SOLD_OUT'.
   */
  readonly remainingQuantity: number;

  /** ISO 8601 timestamp when the listing was first created. */
  readonly listingCreatedAt: string;

  // ─── Trade fields ────────────────────────────────────────────────────────────

  /**
   * Trade identifier (UUID).
   * `null` when no trade has been initiated from this listing.
   */
  readonly tradeId: string | null;

  /**
   * User ID of the buyer.
   * `null` when no trade exists.
   */
  readonly buyerId: string | null;

  /**
   * Trade modality chosen by the buyer.
   * String value of `TradeType` enum: 'ITEM_FOR_CASH' | 'ITEM_FOR_ITEM' | 'MIXED'.
   * `null` when no trade exists.
   */
  readonly tradeType: string | null;

  /**
   * Current trade lifecycle state.
   * String value of `TradeState` enum: 'PENDING' | 'IN_PAYMENT' | 'IN_ESCROW' |
   * 'PAYMENT_FAILED' | 'COMPLETED' | 'CANCELLED' | 'DISPUTED' | 'SUSPENDED'.
   * `null` when no trade exists.
   */
  readonly tradeState: string | null;

  /**
   * ISO 8601 timestamp when the trade was created.
   * `null` when no trade exists.
   */
  readonly tradeCreatedAt: string | null;

  // ─── Payment fields ──────────────────────────────────────────────────────────

  /**
   * Payment request identifier (UUID).
   * `null` when no payment has been initiated for this trade.
   */
  readonly paymentId: string | null;

  /**
   * Payment lifecycle status.
   * String value of `PaymentStatus` enum: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' |
   * 'FAILED' | 'CANCELLED'.
   * `null` when no payment exists.
   */
  readonly paymentStatus: string | null;

  /**
   * Payment channel chosen by the buyer.
   * String value of `PaymentMethod` enum: 'MILEAGE' | 'EXTERNAL_PG' | 'MILEAGE_AND_PG'.
   * `null` when no payment exists.
   */
  readonly paymentMethod: string | null;

  /**
   * Total amount to be collected in the smallest currency unit.
   * `null` when no payment exists.
   */
  readonly paymentAmount: number | null;

  /**
   * ISO 4217 currency code of the payment (e.g. 'KRW').
   * `null` when no payment exists.
   */
  readonly paymentCurrency: string | null;

  /**
   * ISO 8601 timestamp when the payment request was created.
   * `null` when no payment exists.
   */
  readonly paymentCreatedAt: string | null;

  // ─── Convenience flags ────────────────────────────────────────────────────────

  /**
   * `true` when `listingStatus === 'ACTIVE'`, meaning the listing can still be
   * purchased by buyers.
   */
  readonly isListingActive: boolean;

  /**
   * `true` when `tradeState === 'COMPLETED'`, meaning the exchange has been
   * confirmed by both parties and funds have been released to the seller.
   * `false` when no trade exists or the trade has not yet completed.
   */
  readonly isTradeCompleted: boolean;

  /**
   * `true` when `paymentStatus === 'SUCCEEDED'`, meaning payment has been
   * fully collected.
   * `false` when no payment exists or it has not yet succeeded.
   */
  readonly isPaymentSucceeded: boolean;
}
