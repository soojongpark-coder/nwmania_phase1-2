import { ProductType }        from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }      from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AttributeValueType } from '../../domains/listing/domain/enums/AttributeValueType.enum';
import { Listing }            from '../../domains/listing/domain/entities/Listing.entity';

// ─── Attribute entry ────────────────────────────────────────────────────────

export interface ListingAttributeView {
  readonly key:   string;
  readonly type:  AttributeValueType;
  readonly value: string | number | boolean | readonly string[];
}

// ─── Listing detail view ────────────────────────────────────────────────────

/**
 * ListingDetailView — enriched read model for listing detail pages.
 *
 * Extends the basic ListingReadModel with:
 *   - Full attribute list (for rendering game-specific properties)
 *   - Attribute count for summary display
 *   - Separate from search result shape (no pagination metadata)
 *
 * Suitable for: buyer detail pages, seller listing management, admin view.
 * Not suitable for: order/payment decisions (use the aggregate directly).
 */
export interface ListingDetailView {
  readonly listingId:     string;
  readonly sellerId:      string;
  readonly gameCode:      string;
  readonly productType:   ProductType;
  readonly title:         string;
  readonly price:         number;
  readonly currency:      string;
  readonly quantity:      number;
  readonly status:        ListingStatus;
  readonly isTerminal:    boolean;
  readonly isPurchasable: boolean;

  /** Full attribute list for rendering. */
  readonly attributes:    readonly ListingAttributeView[];
  readonly attributeCount: number;

  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Project a Listing entity to a ListingDetailView.
 */
export function toListingDetailView(listing: Listing): ListingDetailView {
  const attrs: ListingAttributeView[] = listing.attributes.getAll().map((a) => ({
    key:   a.key,
    type:  a.type,
    value: a.rawValue,
  }));

  return {
    listingId:      listing.id.value,
    sellerId:       listing.sellerId,
    gameCode:       listing.gameCode,
    productType:    listing.productType,
    title:          listing.title,
    price:          listing.price,
    currency:       listing.currency,
    quantity:       listing.quantity,
    status:         listing.status,
    isTerminal:     listing.isTerminal,
    isPurchasable:  listing.status === ListingStatus.ACTIVE,
    attributes:     attrs,
    attributeCount: attrs.length,
    createdAt:      listing.createdAt.toISOString(),
    updatedAt:      listing.updatedAt.toISOString(),
  };
}
