import { ProductType }   from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus } from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AttributeFilter } from './AttributeFilter';

/**
 * ListingSearchCriteria — combined filter parameters for attribute-aware
 * listing search.
 *
 * All fields are optional. When multiple filters are supplied, they are
 * ANDed together (a listing must match every specified criterion).
 *
 * ─── Base filters ─────────────────────────────────────────────────────────────
 *
 *   Standard listing-level fields inherited from the Phase 2 search DTO.
 *
 * ─── Attribute filters ───────────────────────────────────────────────────────
 *
 *   New in Phase 3. Each AttributeFilter specifies a key, operator, and
 *   value to match against the listing's ProductAttributeCollection.
 *   Multiple attribute filters are ANDed.
 *
 * ─── Pagination ──────────────────────────────────────────────────────────────
 *
 *   Offset-based for Phase 3. Cursor-based pagination can be added later
 *   without breaking the interface.
 *
 * @example
 * const criteria: ListingSearchCriteria = {
 *   gameCode: 'maplestory',
 *   productType: ProductType.GAME_ACCOUNT,
 *   status: ListingStatus.ACTIVE,
 *   attributeFilters: [
 *     { key: 'level', operator: AttributeFilterOperator.GTE, value: 200 },
 *     { key: 'server_name', operator: AttributeFilterOperator.EQ, value: 'Bera' },
 *   ],
 *   limit: 20,
 *   offset: 0,
 * };
 */
export interface ListingSearchCriteria {
  // ─── Base filters ───────────────────────────────────────────────────────

  /** Filter by game code (case-insensitive match). */
  readonly gameCode?: string;

  /** Filter by product type (exact match). */
  readonly productType?: ProductType;

  /** Filter by seller ID (exact match). */
  readonly sellerId?: string;

  /** Filter by listing status (exact match). */
  readonly status?: ListingStatus;

  /** Inclusive minimum price (smallest currency unit). */
  readonly minPrice?: number;

  /** Inclusive maximum price (smallest currency unit). */
  readonly maxPrice?: number;

  // ─── Attribute filters ──────────────────────────────────────────────────

  /** Attribute-level filters. All are ANDed together. */
  readonly attributeFilters?: readonly AttributeFilter[];

  // ─── Pagination ─────────────────────────────────────────────────────────

  /** Maximum number of results to return. Defaults to 20. */
  readonly limit?: number;

  /** Number of results to skip (offset-based pagination). Defaults to 0. */
  readonly offset?: number;
}

/** Default page size when limit is not specified. */
export const DEFAULT_SEARCH_LIMIT = 20;

/** Maximum allowed page size. */
export const MAX_SEARCH_LIMIT = 100;
