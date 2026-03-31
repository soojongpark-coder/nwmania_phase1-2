import { z } from 'zod';

/**
 * Zod schema for the ReleaseReservedWalletAmount request body.
 *
 * Releasing a reservation returns the held funds to the wallet's available
 * balance. Used when the operation that created the hold is cancelled or fails
 * (e.g. a trade is cancelled after funds were reserved).
 *
 * ─── Field notes ──────────────────────────────────────────────────────────────
 *
 *   `walletId`       — identifies the wallet that holds the reservation.
 *   `reservationId`  — the UUID returned by ReserveWalletAmount.
 *   `correlationId`  — optional tracing ID; defaults to a generated UUID if absent.
 */
export const ReleaseReservedWalletAmountRequestSchema = z.object({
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

export type ReleaseReservedWalletAmountRequestDto = z.infer<
  typeof ReleaseReservedWalletAmountRequestSchema
>;
