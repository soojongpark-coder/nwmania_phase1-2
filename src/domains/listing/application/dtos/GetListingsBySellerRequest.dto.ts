import { z }           from 'zod';
import { ListingStatus } from '../../domain/enums/ListingStatus.enum';

/**
 * Zod schema for the GetListingsBySeller query.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   `sellerId` — required. The seller whose listings to fetch.
 *                Phase 3 migration: replace with the authenticated user ID from
 *                the JWT context so sellers can only query their own listings
 *                without passing their ID explicitly.
 *
 *   `status`   — optional filter. When present, only listings in that status are
 *                returned. When omitted, all statuses are included.
 *
 *   `limit`    — optional upper bound on the number of results (1–200).
 *                Phase 3: replace with cursor-based pagination.
 *
 * @example
 * // Controller — merge path param with query string:
 * const parsed = GetListingsBySellerRequestSchema.safeParse({
 *   sellerId: req.params.sellerId,
 *   status:   req.query.status,
 *   limit:    req.query.limit ? Number(req.query.limit) : undefined,
 * });
 */
export const GetListingsBySellerRequestSchema = z.object({
  /** The seller's user ID. Required. */
  sellerId: z
    .string({ required_error: 'sellerId is required' })
    .min(1, 'sellerId must not be empty')
    .max(128, 'sellerId is too long'),

  /**
   * Optional status filter.
   * When provided, only listings in the given status are returned.
   */
  status: z
    .nativeEnum(ListingStatus, {
      invalid_type_error: `status must be one of: ${Object.values(ListingStatus).join(', ')}`,
    })
    .optional(),

  /**
   * Optional result cap. Must be an integer between 1 and 200 inclusive.
   * Phase 3: replace with a cursor/page token for scalable pagination.
   */
  limit: z
    .number({ invalid_type_error: 'limit must be a number' })
    .int('limit must be an integer')
    .min(1, 'limit must be at least 1')
    .max(200, 'limit must not exceed 200')
    .optional(),
});

/** Validated request DTO produced by `GetListingsBySellerRequestSchema.parse()`. */
export type GetListingsBySellerRequestDto = z.infer<typeof GetListingsBySellerRequestSchema>;
