import { z } from 'zod';

/**
 * Resolution outcome — what happens as a result of resolving the dispute.
 *
 *   BUYER_FAVOR             — buyer wins; trade will be cancelled, refund expected
 *   SELLER_FAVOR            — seller wins; trade will be completed
 *   CANCEL_TRADE            — trade cancelled without favouring either party
 *                             (e.g. mutual fault, policy violation by both)
 *   MANUAL_REVIEW_COMPLETE  — dispute closed after review; no trade state change
 *                             (e.g. informational dispute, duplicate, withdrawn)
 */
export enum ResolutionOutcome {
  BUYER_FAVOR            = 'BUYER_FAVOR',
  SELLER_FAVOR           = 'SELLER_FAVOR',
  CANCEL_TRADE           = 'CANCEL_TRADE',
  MANUAL_REVIEW_COMPLETE = 'MANUAL_REVIEW_COMPLETE',
}

/**
 * Validated input for the ResolveDispute use case.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   disputeId   — the dispute to resolve (must be UNDER_REVIEW)
 *   resolvedBy  — admin / reviewer user ID
 *   outcome     — resolution outcome determining trade impact
 *   reason      — explanation of the decision (logged, surfaced to parties)
 */
export const ResolveDisputeRequestSchema = z.object({
  disputeId: z
    .string()
    .uuid('disputeId must be a valid UUID'),

  resolvedBy: z
    .string()
    .trim()
    .min(1, 'resolvedBy must not be empty')
    .max(128, 'resolvedBy must not exceed 128 characters'),

  outcome: z.nativeEnum(ResolutionOutcome, {
    errorMap: () => ({ message: 'outcome must be a valid ResolutionOutcome' }),
  }),

  reason: z
    .string()
    .trim()
    .min(1,    'reason must not be empty')
    .max(1000, 'reason must not exceed 1000 characters'),
});

export type ResolveDisputeRequestDto = z.infer<typeof ResolveDisputeRequestSchema>;
