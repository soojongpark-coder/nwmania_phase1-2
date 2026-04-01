import { z }               from 'zod';
import { DisputeReason }   from '../../domains/dispute/domain/enums/DisputeReason.enum';

/**
 * Validated input for the OpenDispute use case.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   tradeId         — the trade to dispute (must be IN_ESCROW or WAITING_SELLER)
 *   raisedByUserId  — the user raising the dispute (must be buyer or seller)
 *   reason          — categorised dispute reason
 *   description     — free-text explanation of the issue
 */
export const OpenDisputeRequestSchema = z.object({
  tradeId: z
    .string()
    .uuid('tradeId must be a valid UUID'),

  raisedByUserId: z
    .string()
    .trim()
    .min(1, 'raisedByUserId must not be empty')
    .max(128, 'raisedByUserId must not exceed 128 characters'),

  reason: z
    .nativeEnum(DisputeReason, {
      errorMap: () => ({ message: 'reason must be a valid DisputeReason' }),
    }),

  description: z
    .string()
    .trim()
    .min(1,    'description must not be empty')
    .max(2000, 'description must not exceed 2000 characters'),
});

export type OpenDisputeRequestDto = z.infer<typeof OpenDisputeRequestSchema>;
