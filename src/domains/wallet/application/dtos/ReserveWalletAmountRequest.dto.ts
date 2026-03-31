import { z } from 'zod';

/**
 * Zod schema for the ReserveWalletAmount request body.
 *
 * Validated by the controller before the use case is called.
 * The use case always receives well-formed inputs — no structural validation
 * inside the use case itself.
 *
 * ─── Field notes ──────────────────────────────────────────────────────────────
 *
 *   `amount`        — integer in the smallest currency unit (e.g. KRW, no decimals).
 *   `referenceId`   — opaque identifier of the operation creating the hold
 *                     (e.g. a trade UUID). Used for audit and idempotency checks.
 *   `referenceType` — namespace for `referenceId` (e.g. "trade", "order").
 *   `expiresAt`     — optional ISO 8601 datetime. When omitted, the reservation
 *                     does not auto-expire; it must be settled or released explicitly.
 *   `correlationId` — optional tracing ID. Defaults to a generated UUID in the
 *                     use case when absent.
 */
export const ReserveWalletAmountRequestSchema = z.object({
  walletId: z
    .string({ required_error: 'walletId is required' })
    .uuid('walletId must be a valid UUID'),

  amount: z
    .number({ required_error: 'amount is required' })
    .int('amount must be an integer (smallest currency unit)')
    .positive('amount must be greater than zero'),

  currency: z
    .string({ required_error: 'currency is required' })
    .min(1, 'currency must not be empty')
    .max(10, 'currency code is too long'),

  referenceId: z
    .string({ required_error: 'referenceId is required' })
    .min(1, 'referenceId must not be empty'),

  referenceType: z
    .string({ required_error: 'referenceType is required' })
    .min(1, 'referenceType must not be empty'),

  expiresAt: z
    .string()
    .datetime({ message: 'expiresAt must be a valid ISO 8601 datetime' })
    .optional(),

  correlationId: z
    .string()
    .min(1, 'correlationId must not be empty')
    .optional(),
});

export type ReserveWalletAmountRequestDto = z.infer<
  typeof ReserveWalletAmountRequestSchema
>;
