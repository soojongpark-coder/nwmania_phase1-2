import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { ProductType }   from '../../domain/enums/ProductType.enum';
import { Listing }       from '../../domain/entities/Listing.entity';

/**
 * ListingReadModel — the canonical read DTO for a single Listing.
 *
 * Used as the response payload for every Listing read path:
 *   - GetListingByIdUseCase   → wraps a single ListingReadModel
 *   - GetListingsBySellerUseCase → wraps a ListingReadModel[]
 *   - SearchListingsUseCase   → wraps a ListingReadModel[]
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - All fields are readonly and scalar — no domain entities or value objects
 *     cross the application boundary.
 *   - Timestamps are ISO 8601 strings for unambiguous serialisation.
 *   - `isTerminal` and `isPurchasable` are pre-computed convenience flags so
 *     clients never need to replicate status-set logic on the frontend.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `version` — optimistic concurrency detail; not a client concern.
 *   - Domain events — dispatched internally, never surfaced in read responses.
 *   - Trade/Wallet/Payment fields — Listing is independent of those domains.
 *     A future BuyerListingView may enrich this model with aggregated trade
 *     data, but that enrichment lives in a separate read model, not here.
 */
export interface ListingReadModel {
  /** The listing's UUID v4. */
  readonly listingId: string;

  /** Seller's platform user ID. */
  readonly sellerId: string;

  /** Short game identifier (e.g. "BDO", "LINEAGE2"). */
  readonly gameCode: string;

  /** Category of the product being listed. */
  readonly productType: ProductType;

  /** Display title shown to buyers. */
  readonly title: string;

  /**
   * Asking price in the smallest currency unit (e.g. ₩50,000 → 50000 for KRW).
   * Always a positive integer.
   */
  readonly price: number;

  /** ISO 4217 currency code (e.g. "KRW"). */
  readonly currency: string;

  /**
   * Units currently in stock.
   * 0 when status is SOLD_OUT; positive otherwise.
   */
  readonly quantity: number;

  /** Current lifecycle status. */
  readonly status: ListingStatus;

  /**
   * True when the listing is in a terminal state (CLOSED).
   * A terminal listing cannot transition to any other status.
   * Pre-computed from status so clients need not maintain a status-set copy.
   */
  readonly isTerminal: boolean;

  /**
   * True when buyers can currently purchase from this listing.
   * Equivalent to `status === ACTIVE` — a listing must be both ACTIVE
   * and have quantity > 0 (enforced by the publish() domain method).
   * Pre-computed for buyer-facing UI convenience.
   */
  readonly isPurchasable: boolean;

  /** ISO 8601 timestamp when the listing was created. */
  readonly createdAt: string;

  /** ISO 8601 timestamp of the most recent mutation. */
  readonly updatedAt: string;
}

/**
 * Map a Listing aggregate to a ListingReadModel.
 *
 * Uses only public aggregate getters — never bypasses encapsulation.
 * All read use cases share this single mapper.
 *
 * @example
 * const model = toListingReadModel(listing);
 * return Result.ok(model);
 */
export function toListingReadModel(listing: Listing): ListingReadModel {
  return {
    listingId:     listing.id.value,
    sellerId:      listing.sellerId,
    gameCode:      listing.gameCode,
    productType:   listing.productType,
    title:         listing.title,
    price:         listing.price,
    currency:      listing.currency,
    quantity:      listing.quantity,
    status:        listing.status,
    isTerminal:    listing.isTerminal,
    isPurchasable: listing.status === ListingStatus.ACTIVE,
    createdAt:     listing.createdAt.toISOString(),
    updatedAt:     listing.updatedAt.toISOString(),
  };
}
