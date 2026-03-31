import { z } from 'zod';

/**
 * Zod schema for the UpdateListing HTTP request.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   `listingId` — identity of the listing to update. Sourced from the URL path
 *                 parameter and merged into this DTO by the controller.
 *
 *   `title`     — optional. When present, replaces the current title entirely.
 *                 Must be a non-empty string within 200 characters.
 *
 *   `price`     — optional. When present, replaces the current price.
 *                 Positive integer in the smallest currency unit (e.g. ₩50,000 → 50000).
 *
 *   `quantity`  — optional. When present, sets the current stock to this absolute
 *                 value (not an increment). Must be a positive integer.
 *                 Use the Trade/purchase flow to decrement quantity on purchase;
 *                 use this field only for seller-initiated inventory corrections.
 *
 * ─── At-least-one constraint ─────────────────────────────────────────────────
 *
 *   A request that provides no updatable fields is rejected at the schema level.
 *   This prevents empty PATCH requests from creating a save() round-trip with
 *   no state change, and forces callers to be explicit about intent.
 *
 * ─── What this does NOT validate ─────────────────────────────────────────────
 *
 *   - Whether the listing exists (checked by the use case via repository).
 *   - Whether the caller is the listing's owner (future auth middleware).
 *   - Whether the listing is in an editable status (enforced by the aggregate).
 *
 * @example
 * // Controller — merge path param with body:
 * const parsed = UpdateListingRequestSchema.safeParse({
 *   listingId: req.params.id,
 *   ...req.body,
 * });
 *
 * // Update price only:
 * { listingId: '550e8400-...', price: 45000 }
 *
 * // Update title and quantity together:
 * { listingId: '550e8400-...', title: 'Kzarka Longsword +15 TRI', quantity: 2 }
 */
export const UpdateListingRequestSchema = z
  .object({
    /**
     * UUID v4 of the listing to update.
     * Sourced from the URL path parameter — not from the request body.
     */
    listingId: z
      .string({ required_error: 'listingId is required' })
      .uuid('listingId must be a valid UUID v4'),

    /**
     * New display title. Replaces the current title when provided.
     * Max 200 characters (matches TITLE_MAX_LENGTH in the domain entity).
     */
    title: z
      .string()
      .min(1, 'title must not be empty')
      .max(200, 'title must not exceed 200 characters')
      .optional(),

    /**
     * New asking price in the smallest currency unit.
     * Replaces the current price when provided. Must be a positive integer.
     */
    price: z
      .number({ invalid_type_error: 'price must be a number' })
      .int('price must be an integer (use the smallest currency unit, e.g. cents or won)')
      .positive('price must be greater than 0')
      .optional(),

    /**
     * New absolute stock quantity.
     * Replaces the current quantity when provided. Must be a positive integer.
     */
    quantity: z
      .number({ invalid_type_error: 'quantity must be a number' })
      .int('quantity must be an integer')
      .positive('quantity must be greater than 0')
      .optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.price !== undefined ||
      data.quantity !== undefined,
    {
      message: 'At least one of title, price, or quantity must be provided',
      // Empty path targets the root object so the error appears at the form level.
      path: [],
    },
  );

/**
 * Validated, typed request DTO produced by `UpdateListingRequestSchema.parse()`.
 *
 * The controller constructs this; the use case receives it.
 * Optional fields are `undefined` when not provided — the use case skips
 * calling the corresponding domain method for absent fields.
 */
export type UpdateListingRequestDto = z.infer<typeof UpdateListingRequestSchema>;
