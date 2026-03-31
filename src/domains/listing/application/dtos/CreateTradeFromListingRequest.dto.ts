import { z }         from 'zod';
import { TradeType } from '../../../trade/domain/enums/TradeType.enum';

/**
 * Zod schema for the CreateTradeFromListing command.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   `listingId`  — UUID of the listing the buyer wishes to purchase from.
 *                  Must be an ACTIVE listing with sufficient quantity.
 *
 *   `buyerId`    — Identity of the user submitting the purchase.
 *                  Phase 3: replace with the authenticated user ID from the
 *                  JWT context so it cannot be spoofed in the request body.
 *
 *   `quantity`   — Number of units the buyer wants to purchase (≥ 1).
 *                  Must not exceed the listing's current available quantity.
 *
 *   `tradeType`  — The trade modality for this exchange.
 *                  Passed through to the Trade aggregate on creation.
 *
 * ─── Cross-field validation ───────────────────────────────────────────────────
 *
 *   "Buyer is not the seller" is intentionally NOT enforced at schema level —
 *   it requires the listing's sellerId, which is only known after the listing
 *   is loaded in the use case. The use case enforces this guard.
 *
 * @example
 * const parsed = CreateTradeFromListingRequestSchema.safeParse({
 *   listingId: '550e8400-e29b-41d4-a716-446655440000',
 *   buyerId:   'usr_buyer',
 *   quantity:  2,
 *   tradeType: TradeType.ITEM_FOR_CASH,
 * });
 */
export const CreateTradeFromListingRequestSchema = z.object({
  /** UUID of the listing to purchase from. */
  listingId: z
    .string({ required_error: 'listingId is required' })
    .uuid('listingId must be a valid UUID v4'),

  /**
   * The buyer's user ID.
   * Phase 3: sourced from req.user.id (JWT), not the request body.
   */
  buyerId: z
    .string({ required_error: 'buyerId is required' })
    .min(1, 'buyerId must not be empty')
    .max(128, 'buyerId is too long'),

  /** Number of units to purchase. Must be a positive integer. */
  quantity: z
    .number({ required_error: 'quantity is required', invalid_type_error: 'quantity must be a number' })
    .int('quantity must be an integer')
    .positive('quantity must be greater than 0'),

  /**
   * Trade modality for the resulting Trade aggregate.
   * Must be a value from the TradeType enum.
   */
  tradeType: z.nativeEnum(TradeType, {
    required_error:    'tradeType is required',
    invalid_type_error: `tradeType must be one of: ${Object.values(TradeType).join(', ')}`,
  }),
});

/** Validated request DTO produced by `CreateTradeFromListingRequestSchema.parse()`. */
export type CreateTradeFromListingRequestDto = z.infer<typeof CreateTradeFromListingRequestSchema>;
