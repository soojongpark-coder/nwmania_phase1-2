import { z } from 'zod';

/**
 * Zod schema for the GetListingById path-parameter input.
 *
 * The controller parses `req.params.id` through this schema before calling the
 * use case. A syntactically invalid ID is rejected here (400) so the use case
 * only ever receives a well-formed UUID string, and `ListingId.from()` inside
 * the use case will not throw for structural reasons.
 *
 * @example
 * // Controller:
 * const parsed = GetListingByIdRequestSchema.safeParse({ listingId: req.params.id });
 * if (!parsed.success) throw new ValidationException('Invalid path parameter', ...);
 */
export const GetListingByIdRequestSchema = z.object({
  /** UUID v4 of the listing to retrieve. Sourced from the URL path parameter. */
  listingId: z
    .string({ required_error: 'listingId is required' })
    .uuid('listingId must be a valid UUID v4'),
});

/** Validated request DTO produced by `GetListingByIdRequestSchema.parse()`. */
export type GetListingByIdRequestDto = z.infer<typeof GetListingByIdRequestSchema>;
