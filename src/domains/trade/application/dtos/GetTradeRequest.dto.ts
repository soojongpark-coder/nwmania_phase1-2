import { z } from 'zod';

/**
 * Zod schema for the GetTrade path-parameter input.
 *
 * The controller parses `req.params.id` through this schema before calling the
 * use case. A syntactically invalid ID is rejected here (400) so that the use
 * case only ever receives a well-formed UUID string, and `TradeId.from()` in
 * the use case will not throw for structural reasons.
 */
export const GetTradeRequestSchema = z.object({
  tradeId: z
    .string({ required_error: 'tradeId is required' })
    .uuid('tradeId must be a valid UUID v4'),
});

/**
 * Validated request DTO produced by `GetTradeRequestSchema.parse()`.
 *
 * The controller constructs this from `req.params`; the use case receives it.
 */
export type GetTradeRequestDto = z.infer<typeof GetTradeRequestSchema>;
