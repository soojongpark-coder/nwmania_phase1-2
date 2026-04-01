import { z }                  from 'zod';
import { MessageAuthorType }  from '../../domains/trade/domain/enums/MessageAuthorType.enum';

/**
 * Validated input for the AddTradeMessage use case.
 */
export const AddTradeMessageRequestSchema = z.object({
  tradeId: z
    .string()
    .uuid('tradeId must be a valid UUID'),

  authorId: z
    .string()
    .trim()
    .min(1, 'authorId must not be empty')
    .max(128, 'authorId must not exceed 128 characters'),

  authorType: z.nativeEnum(MessageAuthorType, {
    errorMap: () => ({ message: 'authorType must be BUYER, SELLER, ADMIN, or SYSTEM' }),
  }),

  content: z
    .string()
    .trim()
    .min(1,    'content must not be empty')
    .max(5000, 'content must not exceed 5000 characters'),

  isDisputeEvidence: z
    .boolean()
    .optional()
    .default(false),

  metadata: z
    .record(z.unknown())
    .optional(),
});

export type AddTradeMessageRequestDto = z.infer<typeof AddTradeMessageRequestSchema>;
