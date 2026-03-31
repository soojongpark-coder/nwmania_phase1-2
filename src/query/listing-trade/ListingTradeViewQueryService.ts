import { IListingRepository }        from '../../domains/listing/domain/repository/IListingRepository';
import { ITradeRepository }          from '../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository } from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { ListingId }                 from '../../domains/listing/domain/value-objects/ListingId.vo';
import { TradeId }                   from '../../domains/trade/domain/value-objects/TradeId.vo';
import { Listing }                   from '../../domains/listing/domain/entities/Listing.entity';
import { Trade }                     from '../../domains/trade/domain/entities/Trade.entity';
import { PaymentRequest }            from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { ListingStatus }             from '../../domains/listing/domain/enums/ListingStatus.enum';
import { TradeState }                from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }             from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { ListingTradeView }          from './ListingTradeView';

// ─── Private projection helper ─────────────────────────────────────────────────

/**
 * Project a Listing + optional Trade + optional PaymentRequest into a flat
 * `ListingTradeView`. Called internally by both public query methods.
 *
 * All three domain aggregates are accessed only through their public getters —
 * no snapshots or internals are touched.
 */
function toListingTradeView(
  listing: Listing,
  trade:   Trade          | null,
  payment: PaymentRequest | null,
): ListingTradeView {
  return {
    // ── Listing fields ────────────────────────────────────────────────────────
    listingId:         listing.id.value,
    sellerId:          listing.sellerId,
    gameCode:          listing.gameCode,
    productType:       listing.productType,
    title:             listing.title,
    price:             listing.price,
    currency:          listing.currency,
    listingStatus:     listing.status,
    remainingQuantity: listing.quantity,
    listingCreatedAt:  listing.createdAt.toISOString(),

    // ── Trade fields ──────────────────────────────────────────────────────────
    tradeId:        trade  ? trade.id.value              : null,
    buyerId:        trade  ? trade.buyerId               : null,
    tradeType:      trade  ? trade.type                  : null,
    tradeState:     trade  ? trade.state                 : null,
    tradeCreatedAt: trade  ? trade.createdAt.toISOString() : null,

    // ── Payment fields ────────────────────────────────────────────────────────
    paymentId:        payment ? payment.id.value                    : null,
    paymentStatus:    payment ? payment.status                      : null,
    paymentMethod:    payment ? payment.paymentMethod               : null,
    paymentAmount:    payment ? payment.amount                      : null,
    paymentCurrency:  payment ? payment.currency                    : null,
    paymentCreatedAt: payment ? payment.createdAt.toISOString()     : null,

    // ── Convenience flags ─────────────────────────────────────────────────────
    isListingActive:    listing.status === ListingStatus.ACTIVE,
    isTradeCompleted:   trade   ? trade.state    === TradeState.COMPLETED      : false,
    isPaymentSucceeded: payment ? payment.status === PaymentStatus.SUCCEEDED   : false,
  };
}

// ─── Query service ─────────────────────────────────────────────────────────────

/**
 * ListingTradeViewQueryService — read-only query service for pilot/internal
 * monitoring dashboards.
 *
 * Assembles `ListingTradeView` projections by loading aggregates from three
 * domain repositories and combining their data into a single flat DTO. It does
 * not call any domain methods, does not raise domain events, and does not
 * mutate any aggregate.
 *
 * ─── Domain boundary contract ─────────────────────────────────────────────────
 *
 *   This service lives in the **query layer** (`src/query/`) — outside the
 *   application layer. It is allowed to reach into multiple bounded contexts
 *   to assemble views, but only for reading:
 *
 *     ✓  May call `findById`, `findBySellerId`, `findByTradeId`, etc.
 *     ✗  Must never call `save()`, domain methods, or dispatch events.
 *     ✗  Returned views must never be passed into a use case or domain service.
 *
 * ─── Listing → Trade correlation note ────────────────────────────────────────
 *
 *   The Trade domain does not store a `listingId` foreign key (by design — the
 *   Trade aggregate has no knowledge of the Listing context). Correlation is
 *   therefore performed via `sellerId`:
 *
 *     findByListingId  → loads listing → uses listing.sellerId
 *                        → `tradeRepo.findBySellerId(sellerId)`
 *
 *   For the pilot (single-seller, small trade volume) this is sufficient.
 *   Phase 2 will add a `listingId` column to the trades table to make the
 *   join exact and eliminate cross-listing bleed for sellers with many listings.
 *
 * ─── Error surface ─────────────────────────────────────────────────────────────
 *
 *   Both methods return `null` instead of throwing when the primary record is
 *   not found. Callers convert `null` to an appropriate HTTP 404 response.
 *
 *   All repository I/O errors (network, DB) bubble up as unhandled rejections —
 *   the global error handler is responsible for turning them into 500 responses.
 *
 * @example
 * // In an Express route handler (internal monitoring endpoint):
 * const views = await queryService.findByListingId(req.params.listingId);
 * if (!views) return res.status(404).json({ error: 'Listing not found' });
 * res.json(views);
 *
 * @example
 * // Trade-first lookup:
 * const view = await queryService.findByTradeId(req.params.tradeId);
 * if (!view) return res.status(404).json({ error: 'Trade not found' });
 * res.json(view);
 */
export class ListingTradeViewQueryService {
  constructor(
    private readonly _listingRepo: IListingRepository,
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _paymentRepo: IPaymentRequestRepository,
  ) {}

  // ─── findByListingId ────────────────────────────────────────────────────────

  /**
   * Return all trade+payment views for a given listing.
   *
   * ─── Return semantics ─────────────────────────────────────────────────────
   *
   *   `null`     — listing does not exist (caller should respond HTTP 404).
   *   `[view]`   — listing exists, no trades yet; the single view has null
   *                trade and payment fields.
   *   `[v1, v2…]`— one view per trade found for the listing's seller.
   *
   * ─── Correlation ──────────────────────────────────────────────────────────
   *
   *   Trades are correlated via `sellerId` (see class-level note above).
   *   Phase 2 will add an exact `listingId` join.
   *
   * ─── Side effects ─────────────────────────────────────────────────────────
   *
   *   None. All repository calls are reads. No aggregates are mutated.
   *
   * @param listingId  The UUID string of the listing to query.
   * @returns Array of views (length ≥ 1) or `null` when the listing is missing.
   */
  async findByListingId(listingId: string): Promise<ListingTradeView[] | null> {
    const listing = await this._listingRepo.findById(ListingId.from(listingId));
    if (!listing) return null;

    const trades = await this._tradeRepo.findBySellerId(listing.sellerId);

    // No trades yet — return a single view with listing info and null trade/payment.
    if (trades.length === 0) {
      return [toListingTradeView(listing, null, null)];
    }

    // For each trade, fan-out to load its payment concurrently.
    const views = await Promise.all(
      trades.map(async (trade) => {
        const payment = await this._paymentRepo.findByTradeId(trade.id.value);
        return toListingTradeView(listing, trade, payment ?? null);
      }),
    );

    return views;
  }

  // ─── findByTradeId ──────────────────────────────────────────────────────────

  /**
   * Return a single listing+trade+payment view for a given trade.
   *
   * ─── Return semantics ─────────────────────────────────────────────────────
   *
   *   `null`  — trade does not exist (caller should respond HTTP 404).
   *   `view`  — trade exists; listing info is drawn from the seller's most
   *             recently created listing (index 0 per `findBySellerId` ordering).
   *             If the seller has no listings, listing fields show fallback
   *             values (sellerId from the trade; other listing fields null).
   *
   * ─── Correlation ──────────────────────────────────────────────────────────
   *
   *   Same `sellerId`-based correlation as `findByListingId` (see class note).
   *
   * ─── Side effects ─────────────────────────────────────────────────────────
   *
   *   None. All repository calls are reads. No aggregates are mutated.
   *
   * @param tradeId  The UUID string of the trade to query.
   * @returns A single view or `null` when the trade is missing.
   */
  async findByTradeId(tradeId: string): Promise<ListingTradeView | null> {
    const trade = await this._tradeRepo.findById(TradeId.from(tradeId));
    if (!trade) return null;

    // Fan-out: load payment and seller's listings concurrently.
    const [payment, listings] = await Promise.all([
      this._paymentRepo.findByTradeId(tradeId),
      this._listingRepo.findBySellerId(trade.sellerId),
    ]);

    // Use the most recently created listing as listing context.
    // findBySellerId orders by createdAt DESC — index 0 is the newest.
    // Returns null when the seller has no listings (edge case for pilot).
    const listing = listings[0] ?? null;
    if (!listing) return null;

    return toListingTradeView(listing, trade, payment ?? null);
  }
}
