import { z } from 'zod';

/**
 * Zod schema for the GetWalletBalance path-parameter input.
 *
 * The controller parses `req.params.walletId` through this schema before
 * calling the use case. An invalid UUID is rejected here with a 400 so the
 * use case always receives a well-formed string and `WalletId.from()` inside
 * the use case will not throw for structural reasons.
 */
export const GetWalletBalanceRequestSchema = z.object({
  walletId: z
    .string({ required_error: 'walletId is required' })
    .uuid('walletId must be a valid UUID'),
});

/**
 * Validated request DTO produced by `GetWalletBalanceRequestSchema.parse()`.
 *
 * The controller constructs this from `req.params`; the use case receives it.
 */
export type GetWalletBalanceRequestDto = z.infer<typeof GetWalletBalanceRequestSchema>;
