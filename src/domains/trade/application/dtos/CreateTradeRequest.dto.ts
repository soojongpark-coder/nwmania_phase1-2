import { z } from 'zod';
import { TradeType } from '../../domain/enums/TradeType.enum';

/**
 * Zod schema for the CreateTrade HTTP request body.
 *
 * Validation here is structural only — it confirms the request is well-formed.
 * Business rules (e.g. user eligibility, item ownership, trade limits) are
 * enforced in the use case and domain layer, not here.
 *
 * ─── What this validates ──────────────────────────────────────────────────────
 *
 *   - Required fields are present.
 *   - String IDs are non-empty (UUID format is enforced by TradeId.from() later).
 *   - tradeType is one of the allowed enum values.
 *   - buyer and seller are not the same user (cross-field rule — safe here because
 *     it is a pure structural check, not a DB-dependent business rule).
 *
 * ─── What this does NOT validate ─────────────────────────────────────────────
 *
 *   - Whether the buyer or seller actually exists.
 *   - Whether the buyer has an active wallet.
 *   - Whether there are already too many open trades for this user.
 *   - Any payment or risk constraints.
 *
 * @example
 * // In a controller:
 * const parsed = CreateTradeRequestSchema.safeParse(req.body);
 * if (!parsed.success) {
 *   const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
 *   throw new ValidationException('Invalid request body', details);
 * }
 * const request = parsed.data;
 */
export const CreateTradeRequestSchema = z
  .object({
    /**
     * The user ID of the buyer (the party who will pay or exchange items).
     * Must be a non-empty string. Full UUID validation happens inside TradeId.
     */
    buyerId: z
      .string({ required_error: 'buyerId is required' })
      .min(1, 'buyerId must not be empty')
      .max(128, 'buyerId is too long'),

    /**
     * The user ID of the seller (the party who provides the item or cash).
     * Must differ from buyerId.
     */
    sellerId: z
      .string({ required_error: 'sellerId is required' })
      .min(1, 'sellerId must not be empty')
      .max(128, 'sellerId is too long'),

    /**
     * The nature of the exchange.
     * Must be one of: ITEM_FOR_CASH | ITEM_FOR_ITEM | MIXED.
     */
    tradeType: z.nativeEnum(TradeType, {
      required_error: 'tradeType is required',
      invalid_type_error: `tradeType must be one of: ${Object.values(TradeType).join(', ')}`,
    }),
  })
  .refine((data) => data.buyerId !== data.sellerId, {
    message: 'buyerId and sellerId must be different users',
    path: ['sellerId'],
  });

/**
 * Validated, typed request DTO produced by `CreateTradeRequestSchema.parse()`.
 *
 * The controller constructs this; the use case receives it.
 * Never construct this manually in tests — use the schema to parse a raw object.
 */
export type CreateTradeRequestDto = z.infer<typeof CreateTradeRequestSchema>;
