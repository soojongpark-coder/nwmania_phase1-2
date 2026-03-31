import { z } from 'zod';

/**
 * Request payload for ExpireTradeUseCase.
 *
 * Typically constructed by a background expiry job that scans for trades
 * whose `expiresAt` has passed. May also be called by an admin endpoint for
 * manual expiration of a specific trade.
 */
export const ExpireTradeRequestSchema = z.object({
  /**
   * UUID of the trade to expire.
   */
  tradeId: z
    .string({ required_error: 'tradeId is required' })
    .uuid('tradeId must be a valid UUID v4'),
});

export type ExpireTradeRequestDto = z.infer<typeof ExpireTradeRequestSchema>;
