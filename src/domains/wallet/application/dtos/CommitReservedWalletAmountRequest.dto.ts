import { z } from 'zod';

/**
 * Zod schema for the CommitReservedWalletAmount request body.
 *
 * Committing a reservation settles the hold: the reserved funds leave the
 * wallet permanently (they are disbursed to the counterparty in a separate step
 * managed by the Payment domain).
 *
 * ─── Field notes ──────────────────────────────────────────────────────────────
 *
 *   `walletId`       — identifies the wallet that holds the reservation.
 *   `reservationId`  — the UUID returned by ReserveWalletAmount.
 *   `correlationId`  — optional tracing ID; defaults to a generated UUID if absent.
 */
export const CommitReservedWalletAmountRequestSchema = z.object({
  walletId: z
    .string({ required_error: 'walletId is required' })
    .uuid('walletId must be a valid UUID'),

  reservationId: z
    .string({ required_error: 'reservationId is required' })
    .min(1, 'reservationId must not be empty'),

  correlationId: z
    .string()
    .min(1, 'correlationId must not be empty')
    .optional(),
});

export type CommitReservedWalletAmountRequestDto = z.infer<
  typeof CommitReservedWalletAmountRequestSchema
>;
