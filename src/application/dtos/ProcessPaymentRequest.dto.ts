import { z } from 'zod';

/**
 * Zod schema for the ProcessPayment HTTP request body.
 *
 *   POST /api/v1/payments/:paymentRequestId/process
 *
 * Validates structure only. Business rules (payment status, trade state,
 * wallet balance) are enforced in the use case and domain layers.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   paymentRequestId — UUID of the PaymentRequest to process. Typically taken
 *                      from the route param rather than the body (see controller).
 *
 *   walletId         — UUID of the buyer's mileage wallet.
 *                      Required when paymentMethod is MILEAGE; absent for EXTERNAL_PG.
 *                      Validated at the use-case level (not structurally here) so
 *                      the schema remains method-agnostic.
 *
 * ─── Why walletId is in the body and not derived ─────────────────────────────
 *
 *   Phase 1: the caller explicitly supplies walletId because there is no
 *   IWalletReadPort to look up the buyer's wallet from the Payment domain.
 *   Phase 2: inject a read port, derive walletId from payment.payerId, and
 *   remove walletId from this schema.
 */
export const ProcessPaymentRequestSchema = z.object({
  /**
   * UUID of the PaymentRequest to process.
   * In the controller this comes from the route param `:paymentRequestId`.
   */
  paymentRequestId: z
    .string({ required_error: 'paymentRequestId is required' })
    .uuid('paymentRequestId must be a valid UUID'),

  /**
   * UUID of the buyer's mileage wallet.
   * Required for MILEAGE payments; omit or pass null for EXTERNAL_PG.
   */
  walletId: z
    .string()
    .uuid('walletId must be a valid UUID')
    .optional(),
});

/** Validated, typed request DTO produced by `ProcessPaymentRequestSchema.parse()`. */
export type ProcessPaymentRequestDto = z.infer<typeof ProcessPaymentRequestSchema>;
