import { z }           from 'zod';
import { ProductType } from '../../domain/enums/ProductType.enum';

/**
 * Zod schema for the CreateListing HTTP request body.
 *
 * ─── Validation layers ────────────────────────────────────────────────────────
 *
 *   This schema handles structural validation only — it confirms the request
 *   is well-formed before it reaches the use case.
 *
 *   Layer 1 (here):   Required fields present, correct types, range guards.
 *   Layer 2 (domain): Full business invariants enforced inside the aggregate
 *                     (e.g. TITLE_MAX_LENGTH, integer-only price, etc.)
 *
 * ─── What this validates ──────────────────────────────────────────────────────
 *
 *   - All required fields are present.
 *   - `price` is a positive integer > 0 (stored in smallest currency unit, e.g. ₩).
 *   - `quantity` is a positive integer > 0.
 *   - `productType` is one of the allowed enum values.
 *   - String fields have sane maximum lengths to prevent oversized payloads.
 *   - `currency` is exactly 3 characters (ISO 4217 codes are always 3-letter).
 *
 * ─── What this does NOT validate ─────────────────────────────────────────────
 *
 *   - Whether the seller exists as a platform user.
 *   - Whether the game identified by `gameCode` is supported.
 *   - Whether the seller already has a conflicting listing.
 *   - Any payment or risk constraints.
 *
 * ─── sellerId note ────────────────────────────────────────────────────────────
 *
 *   In Phase 2, `sellerId` is accepted from the request body to allow
 *   integration testing without a live auth layer.
 *   Phase 3: replace `req.body.sellerId` with `req.user.id` (populated by
 *   JWT middleware) and remove `sellerId` from this schema entirely.
 *
 * @example
 * // In a controller:
 * const parsed = CreateListingRequestSchema.safeParse(req.body);
 * if (!parsed.success) {
 *   const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
 *   throw new ValidationException('Invalid request body', details);
 * }
 * const request = parsed.data; // CreateListingRequestDto
 */
export const CreateListingRequestSchema = z.object({
  /**
   * The user ID of the seller posting this listing.
   * Phase 3: sourced from JWT — remove from request body.
   */
  sellerId: z
    .string({ required_error: 'sellerId is required' })
    .min(1, 'sellerId must not be empty')
    .max(128, 'sellerId is too long'),

  /**
   * Short code identifying the game this listing belongs to.
   * Examples: "BDO", "LINEAGE2", "MAPLESTORY".
   * Must match a code known to the platform (enforced at use-case level in Phase 3).
   */
  gameCode: z
    .string({ required_error: 'gameCode is required' })
    .min(1, 'gameCode must not be empty')
    .max(50, 'gameCode must not exceed 50 characters'),

  /**
   * Category of product being listed.
   * Must be one of the supported ProductType enum values.
   */
  productType: z.nativeEnum(ProductType, {
    required_error: 'productType is required',
    invalid_type_error: `productType must be one of: ${Object.values(ProductType).join(', ')}`,
  }),

  /**
   * Display title shown to buyers.
   * Max 200 characters (matches TITLE_MAX_LENGTH in the domain entity).
   */
  title: z
    .string({ required_error: 'title is required' })
    .min(1, 'title must not be empty')
    .max(200, 'title must not exceed 200 characters'),

  /**
   * Asking price in the smallest currency unit (e.g. ₩50,000 → 50000 for KRW).
   * Must be a positive integer greater than zero.
   */
  price: z
    .number({ required_error: 'price is required', invalid_type_error: 'price must be a number' })
    .int('price must be an integer (use the smallest currency unit, e.g. cents or won)')
    .positive('price must be greater than 0'),

  /**
   * ISO 4217 currency code (e.g. "KRW", "USD").
   * Exactly 3 characters — ISO 4217 codes are always 3-letter.
   */
  currency: z
    .string({ required_error: 'currency is required' })
    .length(3, 'currency must be a 3-character ISO 4217 code (e.g. "KRW", "USD")'),

  /**
   * Number of units available for purchase.
   * Must be a positive integer greater than zero.
   * A listing cannot be published with zero stock.
   */
  quantity: z
    .number({ required_error: 'quantity is required', invalid_type_error: 'quantity must be a number' })
    .int('quantity must be an integer')
    .positive('quantity must be greater than 0'),
});

/**
 * Validated, typed request DTO produced by `CreateListingRequestSchema.parse()`.
 *
 * The controller constructs this; the use case receives it.
 * Never construct this manually in application code — parse from raw input via
 * the schema so all coercion and refinement rules are applied consistently.
 */
export type CreateListingRequestDto = z.infer<typeof CreateListingRequestSchema>;
