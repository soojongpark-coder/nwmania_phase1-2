import { ProductType }        from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }      from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AttributeValueType } from '../../domains/listing/domain/enums/AttributeValueType.enum';

// ─── Attribute read model ───────────────────────────────────────────────────

/**
 * Flat attribute entry for search results.
 * Carries the type so consumers can render/parse the value correctly.
 */
export interface AttributeReadModel {
  readonly type:  AttributeValueType;
  readonly value: string | number | boolean | readonly string[];
}

// ─── Search result item ─────────────────────────────────────────────────────

/**
 * ListingSearchResultItem — a single listing in search results.
 *
 * Contains the standard listing fields (matching ListingReadModel shape)
 * plus a flattened `attributes` map for easy client-side rendering and
 * filtering.
 *
 * No domain entities or aggregates leak into this model.
 */
export interface ListingSearchResultItem {
  // ─── Identity ───────────────────────────────────────────────────────────
  readonly listingId: string;
  readonly sellerId:  string;

  // ─── Product ────────────────────────────────────────────────────────────
  readonly gameCode:    string;
  readonly productType: ProductType;
  readonly title:       string;

  // ─── Pricing ────────────────────────────────────────────────────────────
  readonly price:    number;
  readonly currency: string;

  // ─── Inventory ──────────────────────────────────────────────────────────
  readonly quantity: number;

  // ─── Status ─────────────────────────────────────────────────────────────
  readonly status:        ListingStatus;
  readonly isTerminal:    boolean;
  readonly isPurchasable: boolean;

  // ─── Attributes ─────────────────────────────────────────────────────────
  /**
   * Flattened attribute map. Key is the attribute key string, value is
   * the typed attribute entry. Empty object when the listing has no
   * attributes.
   *
   * @example
   * {
   *   "level":       { type: "NUMBER",  value: 80 },
   *   "server_name": { type: "STRING",  value: "Bera" },
   *   "has_pet":     { type: "BOOLEAN", value: true },
   * }
   */
  readonly attributes: Readonly<Record<string, AttributeReadModel>>;

  // ─── Timestamps ─────────────────────────────────────────────────────────
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ─── Search result container ────────────────────────────────────────────────

/**
 * ListingSearchResult — paginated container for search results.
 */
export interface ListingSearchResult {
  /** The matching listings for this page. */
  readonly items: readonly ListingSearchResultItem[];

  /** Total number of listings matching the criteria (before pagination). */
  readonly total: number;

  /** The limit that was applied. */
  readonly limit: number;

  /** The offset that was applied. */
  readonly offset: number;
}
