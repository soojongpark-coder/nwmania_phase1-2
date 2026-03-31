import { z } from 'zod';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';

/**
 * Zod schema for the InitiateBuyRequest HTTP request body.
 *
 * This is the entry point for the cross-domain Buy Request flow:
 *   POST /api/v1/buy-requests
 *
 * Validation is structural only. Business rules (e.g. wallet balance, active
 * trade limits) are enforced in the use case and domain layers.
 *
 * ─── What this validates ──────────────────────────────────────────────────────
 *
 *   - Required fields are present and non-empty.
 *   - tradeType and paymentMethod are known enum values.
 *   - amount is a positive integer (smallest currency unit, e.g. KRW won).
 *   - currency is a 3-letter ISO 4217 code.
 *   - idempotencyKey is present and ≤ 255 characters (mirrors IdempotencyKey.vo).
 *   - buyer and seller are different users.
 *
 * ─── What this does NOT validate ─────────────────────────────────────────────
 *
 *   - Whether users exist.
 *   - Whether the buyer has enough mileage balance.
 *   - Whether an active trade already exists between these users.
 *   - Whether walletId / reservationId are valid UUIDs (Phase 2 concern).
 *
 * ─── Phase 1 / Phase 2 notes ─────────────────────────────────────────────────
 *
 *   - MILEAGE_AND_PG is accepted by the schema but rejected by the use case
 *     (the use case only accepts ATOMIC_PAYMENT_CHANNELS in Phase 1).
 *   - In Phase 2, replace `buyerId` from the body with `req.user.id` from
 *     the JWT middleware; remove it from this schema.
 */
export const InitiateBuyRequestSchema = z
  .object({
    /**
     * Phase 1: accepted from the body for testing without auth middleware.
     * Phase 2: replace with req.user.id (JWT); remove from schema.
     */
    buyerId: z
      .string({ required_error: 'buyerId is required' })
      .min(1, 'buyerId must not be empty')
      .max(128, 'buyerId is too long'),

    /** The user ID of the seller. Must differ from buyerId. */
    sellerId: z
      .string({ required_error: 'sellerId is required' })
      .min(1, 'sellerId must not be empty')
      .max(128, 'sellerId is too long'),

    /** The nature of the exchange. */
    tradeType: z.nativeEnum(TradeType, {
      required_error: 'tradeType is required',
      invalid_type_error: `tradeType must be one of: ${Object.values(TradeType).join(', ')}`,
    }),

    /** Total amount to charge, in the smallest currency unit (e.g. KRW won). */
    amount: z
      .number({ required_error: 'amount is required' })
      .int('amount must be an integer')
      .positive('amount must be positive'),

    /** ISO 4217 currency code (e.g. "KRW"). */
    currency: z
      .string({ required_error: 'currency is required' })
      .length(3, 'currency must be a 3-letter ISO 4217 code')
      .toUpperCase(),

    /** Payment channel chosen by the buyer. */
    paymentMethod: z.nativeEnum(PaymentMethod, {
      required_error: 'paymentMethod is required',
      invalid_type_error: `paymentMethod must be one of: ${Object.values(PaymentMethod).join(', ')}`,
    }),

    /**
     * Client-generated idempotency key.
     * Re-submitting a request with the same key returns the cached response
     * instead of creating a duplicate trade + payment request.
     *
     * Max 255 characters — mirrors IdempotencyKey.MAX_LENGTH.
     */
    idempotencyKey: z
      .string({ required_error: 'idempotencyKey is required' })
      .min(1, 'idempotencyKey must not be empty')
      .max(255, 'idempotencyKey must be at most 255 characters')
      .refine((v) => v === v.trim(), {
        message: 'idempotencyKey must not have leading or trailing whitespace',
      }),
  })
  .refine((data) => data.buyerId !== data.sellerId, {
    message: 'buyerId and sellerId must be different users',
    path: ['sellerId'],
  });

/** Validated, typed request DTO produced by `InitiateBuyRequestSchema.parse()`. */
export type InitiateBuyRequestDto = z.infer<typeof InitiateBuyRequestSchema>;
