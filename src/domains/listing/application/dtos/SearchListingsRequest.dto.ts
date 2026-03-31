import { z }           from 'zod';
import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { ProductType }   from '../../domain/enums/ProductType.enum';

/**
 * Zod schema for the SearchListings query.
 *
 * ─── Phase 2 scope (placeholder) ─────────────────────────────────────────────
 *
 *   This schema defines the full intended filter surface for the listing search
 *   endpoint. In Phase 2 the use case is a structured placeholder — it uses the
 *   repository's `findBySellerId` when `sellerId` is provided, and returns an
 *   empty result set for other filter combinations.
 *
 *   Phase 3 implementation plan:
 *     1. Introduce a dedicated search index (Elasticsearch / OpenSearch) fed by
 *        the ListingCreated / ListingPublished / ListingClosed event stream.
 *     2. Replace `SearchListingsUseCase` with an `IListingSearchPort` adapter
 *        that sends filter parameters to the search engine.
 *     3. All filter fields defined here will map directly to index query clauses,
 *        so the schema is intentionally complete even in Phase 2.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   `gameCode`     — exact-match filter on the game identifier. Phase 3 only.
 *   `productType`  — exact-match filter on product category. Phase 3 only.
 *   `sellerId`     — filter to a specific seller. Functional in Phase 2 via repo.
 *   `status`       — filter by listing status. Functional in Phase 2 via repo
 *                    when combined with `sellerId`.
 *   `minPrice` /
 *   `maxPrice`     — price range filter (inclusive, smallest currency unit).
 *                    Phase 3 only.
 *   `limit`        — max results (1–100). Phase 3: replace with cursor pagination.
 *
 * @example
 * // Buyer browsing ACTIVE items for a specific game (Phase 3):
 * { gameCode: 'BDO', status: 'ACTIVE', productType: 'GAME_ITEM', limit: 20 }
 *
 * // Phase 2 — only the sellerId filter produces results:
 * { sellerId: 'usr_abc', status: 'ACTIVE', limit: 10 }
 */
export const SearchListingsRequestSchema = z.object({
  /**
   * Filter by game code (e.g. "BDO", "LINEAGE2").
   * Phase 3: full-text search against the search index.
   * Phase 2: no-op (returned in the request shape but not applied).
   */
  gameCode: z
    .string()
    .min(1)
    .max(50)
    .optional(),

  /**
   * Filter by product category.
   * Phase 3: term filter on the search index.
   */
  productType: z
    .nativeEnum(ProductType, {
      invalid_type_error: `productType must be one of: ${Object.values(ProductType).join(', ')}`,
    })
    .optional(),

  /**
   * Filter to a specific seller's listings.
   * Functional in Phase 2 — delegated to `repo.findBySellerId()`.
   */
  sellerId: z
    .string()
    .min(1)
    .max(128)
    .optional(),

  /**
   * Filter by listing status.
   * When combined with `sellerId` in Phase 2, applied via repo filter option.
   */
  status: z
    .nativeEnum(ListingStatus, {
      invalid_type_error: `status must be one of: ${Object.values(ListingStatus).join(', ')}`,
    })
    .optional(),

  /**
   * Minimum price filter (inclusive, smallest currency unit).
   * Phase 3: range query on the search index.
   */
  minPrice: z
    .number({ invalid_type_error: 'minPrice must be a number' })
    .int('minPrice must be an integer')
    .positive('minPrice must be greater than 0')
    .optional(),

  /**
   * Maximum price filter (inclusive, smallest currency unit).
   * Phase 3: range query on the search index.
   */
  maxPrice: z
    .number({ invalid_type_error: 'maxPrice must be a number' })
    .int('maxPrice must be an integer')
    .positive('maxPrice must be greater than 0')
    .optional(),

  /**
   * Maximum number of results to return (1–100).
   * Phase 3: replace with cursor/page-token pagination.
   */
  limit: z
    .number({ invalid_type_error: 'limit must be a number' })
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit must not exceed 100')
    .optional(),
})
.refine(
  (data) => {
    // Price range cross-field check: minPrice must not exceed maxPrice.
    if (data.minPrice !== undefined && data.maxPrice !== undefined) {
      return data.minPrice <= data.maxPrice;
    }
    return true;
  },
  { message: 'minPrice must not exceed maxPrice', path: ['minPrice'] },
);

/** Validated request DTO produced by `SearchListingsRequestSchema.parse()`. */
export type SearchListingsRequestDto = z.infer<typeof SearchListingsRequestSchema>;
