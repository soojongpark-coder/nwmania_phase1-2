import { z } from 'zod';

/**
 * Validated input for the CancelTrade use case.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   tradeId       — the trade to cancel (must be in a cancellable state)
 *   reason        — human-readable cancellation reason (logged, surfaced in event)
 *   walletId      — (optional) the buyer's wallet holding an active reservation
 *   reservationId — (optional) the reservation to release on cancellation
 *
 * ─── Wallet fields ────────────────────────────────────────────────────────────
 *
 *   walletId and reservationId must be supplied together or omitted together.
 *   Providing only one is a caller error and is rejected at validation time.
 *
 *   When to supply them:
 *     - Trade is IN_PAYMENT with an active MILEAGE reservation.
 *     - Trade is IN_ESCROW where a reservation is still ACTIVE (edge case).
 *   When to omit them:
 *     - Trade is PENDING (no reservation was ever created).
 *     - Trade is PAYMENT_FAILED (reservation was already released by the payment flow).
 *     - Trade is IN_ESCROW with EXTERNAL_PG payment (no wallet reservation).
 *     - Reservation is already terminal (SETTLED, RELEASED, EXPIRED).
 *
 *   If IDs are supplied but the reservation is no longer ACTIVE, the release
 *   is silently skipped — the trade is still cancelled.
 */
export const CancelTradeRequestSchema = z
  .object({
    tradeId: z.string().uuid('tradeId must be a valid UUID'),
    reason:  z
      .string()
      .trim()
      .min(1,   'reason must not be empty')
      .max(500, 'reason must not exceed 500 characters'),
    walletId:      z.string().uuid('walletId must be a valid UUID').optional(),
    reservationId: z.string().uuid('reservationId must be a valid UUID').optional(),
  })
  .refine(
    (d) =>
      (!d.walletId && !d.reservationId) ||
      (!!d.walletId && !!d.reservationId),
    {
      message:
        'walletId and reservationId must both be provided or both omitted',
      path: ['walletId'],
    },
  );

export type CancelTradeRequestDto = z.infer<typeof CancelTradeRequestSchema>;
