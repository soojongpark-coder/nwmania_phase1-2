import { z } from 'zod';

/**
 * Validated input for the CompleteTrade use case.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   tradeId       — the trade to complete (must be in IN_ESCROW state)
 *   reservationId — the active wallet reservation to settle
 *   walletId      — the buyer's wallet that holds the reservation
 *
 * ─── Validation ───────────────────────────────────────────────────────────────
 *
 *   All three IDs are required UUIDs. The use case guards further business rules
 *   (trade state, reservation status) after validation passes.
 */
export const CompleteTradeRequestSchema = z.object({
  tradeId:       z.string().uuid('tradeId must be a valid UUID'),
  reservationId: z.string().uuid('reservationId must be a valid UUID'),
  walletId:      z.string().uuid('walletId must be a valid UUID'),
});

export type CompleteTradeRequestDto = z.infer<typeof CompleteTradeRequestSchema>;
