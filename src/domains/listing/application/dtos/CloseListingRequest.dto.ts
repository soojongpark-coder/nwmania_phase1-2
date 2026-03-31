import { z } from 'zod';

/**
 * Zod schema for the CloseListing HTTP request.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   `listingId` — UUID v4 of the listing to close. Sourced from the URL path
 *                 parameter and merged into this DTO by the controller.
 *
 *   `reason`    — Required human-readable explanation of why the listing is
 *                 being closed. Persisted in the ListingClosed domain event for
 *                 audit purposes. The domain enforces a maximum of 500 characters.
 *
 * ─── What this does NOT validate ─────────────────────────────────────────────
 *
 *   - Whether the listing exists (checked by the use case via repository).
 *   - Whether the listing is already CLOSED (enforced by the aggregate).
 *   - Whether the caller is the listing's owner (future auth middleware).
 *
 * @example
 * // Controller — merge path param with body:
 * const parsed = CloseListingRequestSchema.safeParse({
 *   listingId: req.params.id,
 *   reason:    req.body.reason,
 * });
 */
export const CloseListingRequestSchema = z.object({
  /**
   * UUID v4 of the listing to close.
   * Sourced from the URL path parameter — not from the request body.
   */
  listingId: z
    .string({ required_error: 'listingId is required' })
    .uuid('listingId must be a valid UUID v4'),

  /**
   * Reason for closing the listing.
   * Required for audit trails — shown to the seller and stored in the event log.
   * Max 500 characters (matches REASON_MAX_LENGTH in the domain entity).
   */
  reason: z
    .string({ required_error: 'reason is required' })
    .min(1, 'reason must not be empty')
    .max(500, 'reason must not exceed 500 characters'),
});

/**
 * Validated, typed request DTO produced by `CloseListingRequestSchema.parse()`.
 *
 * The controller constructs this from the URL path param + request body;
 * the use case receives it.
 */
export type CloseListingRequestDto = z.infer<typeof CloseListingRequestSchema>;
