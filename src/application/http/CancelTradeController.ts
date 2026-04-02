import { Request, Response, NextFunction } from 'express';
import { z }                               from 'zod';
import { CancelTradeUseCase }              from '../use-cases/CancelTradeUseCase';
import { ApiResponse }                     from '../../shared/http/ApiResponse';
import { ValidationException }             from '../../shared/domain/exceptions/ApplicationException';
import { TradeState }                      from '../../domains/trade/domain/enums/TradeState.enum';
import { RefundOutcome }                   from '../dtos/CancelTradeResponse.dto';
import { assertOwnership }                from '../../infrastructure/auth/ownership-check';

// ─── Request schema ───────────────────────────────────────────────────────────

const CancelTradeParamSchema = z.object({
  tradeId: z
    .string({ required_error: 'tradeId is required' })
    .uuid('tradeId must be a valid UUID'),
});

/**
 * Both walletId and reservationId must be provided together (or both omitted).
 * They are only needed when the trade has an active MILEAGE reservation to release.
 * For EXTERNAL_PG or pre-payment cancellations they may be omitted.
 */
const CancelTradeBodySchema = z
  .object({
    reason: z
      .string({ required_error: 'reason is required' })
      .trim()
      .min(1,   'reason must not be empty')
      .max(500, 'reason must not exceed 500 characters'),
    walletId: z
      .string()
      .uuid('walletId must be a valid UUID')
      .optional(),
    reservationId: z
      .string()
      .uuid('reservationId must be a valid UUID')
      .optional(),
  })
  .refine(
    (d) => (!d.walletId && !d.reservationId) || (!!d.walletId && !!d.reservationId),
    {
      message: 'walletId and reservationId must both be provided or both omitted',
      path: ['walletId'],
    },
  );

// ─── HTTP response type ───────────────────────────────────────────────────────

/**
 * HTTP-facing response for POST /api/v1/trades/:tradeId/cancel.
 *
 * Intentionally strips `pendingEvents` from the internal `CancelTradeResponseDto`.
 * Domain events are an implementation detail and must never be serialised to
 * an HTTP client.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   trade.cancelledFromState  — the state the trade was in before cancellation;
 *                               determines whether a refund was attempted.
 *   trade.reason              — the human-readable cancellation reason.
 *   trade.cancelledAt         — ISO 8601 timestamp of the terminal transition.
 *   refundOutcome             — union covering all refund scenarios:
 *     NO_PAYMENT       — trade was cancelled before any payment was attempted.
 *     REFUNDED         — wallet reservation was released (MILEAGE) or gateway
 *                        void was confirmed (EXTERNAL_PG, Phase 2).
 *     PROVIDER_PENDING — refund initiated with an external gateway; awaiting
 *                        async confirmation (EXTERNAL_PG, Phase 2).
 *     SKIPPED          — refund not applicable or handler not registered.
 */
export interface HttpCancelTradeResponseDto {
  trade: {
    readonly tradeId:            string;
    /** Always CANCELLED on this path. */
    readonly state:              TradeState.CANCELLED;
    /** The state the trade was in immediately before this cancellation. */
    readonly cancelledFromState: TradeState;
    readonly reason:             string;
    readonly buyerId:            string;
    readonly sellerId:           string;
    /** ISO 8601 */
    readonly cancelledAt:        string;
  };
  /**
   * Describes what happened to the buyer's payment (if any).
   * Use the `status` discriminant to branch in display logic.
   */
  refundOutcome: RefundOutcome;
}

// ─── Controller ───────────────────────────────────────────────────────────────

/**
 * CancelTradeController — HTTP adapter for the trade cancellation flow.
 *
 * ─── Endpoint ─────────────────────────────────────────────────────────────────
 *
 *   POST /api/v1/trades/:tradeId/cancel
 *
 * ─── What this call does ──────────────────────────────────────────────────────
 *
 *   1. Validates the trade is in a cancellable state
 *      (PENDING | IN_PAYMENT | PAYMENT_FAILED | IN_ESCROW | DISPUTED).
 *   2. Best-effort refund attempt:
 *      - MILEAGE: releases the wallet reservation (returns funds to available).
 *      - EXTERNAL_PG: Phase 1 stub — SKIPPED (no real void call yet).
 *      - No payment yet: NO_PAYMENT — nothing to refund.
 *   3. Transitions the trade to CANCELLED (terminal).
 *   4. Fires the TradeCancellationApplicationEvent for downstream notification.
 *
 * ─── Request ──────────────────────────────────────────────────────────────────
 *
 *   Path:  :tradeId        — UUID of the trade to cancel.
 *   Body:  reason          — Required. Human-readable cancellation reason.
 *          walletId        — UUID of the buyer's wallet (required for MILEAGE refund).
 *          reservationId   — UUID of the reservation to release (required for MILEAGE).
 *
 *   Both walletId and reservationId must be provided together or both omitted.
 *
 * ─── Success (200) ────────────────────────────────────────────────────────────
 *
 *   Mileage refund example:
 *   {
 *     "success": true,
 *     "data": {
 *       "trade": {
 *         "tradeId":            "...",
 *         "state":              "CANCELLED",
 *         "cancelledFromState": "IN_ESCROW",
 *         "reason":             "Buyer requested cancellation",
 *         "buyerId":            "usr_buyer",
 *         "sellerId":           "usr_seller",
 *         "cancelledAt":        "2024-01-15T10:15:00.000Z"
 *       },
 *       "refundOutcome": {
 *         "status":     "REFUNDED",
 *         "method":     "MILEAGE",
 *         "amount":     50000,
 *         "currency":   "KRW",
 *         "reference":  "...",
 *         "refundedAt": "2024-01-15T10:15:00.001Z"
 *       }
 *     }
 *   }
 *
 *   Pre-payment cancellation example:
 *   {
 *     "success": true,
 *     "data": {
 *       "trade": { ..., "cancelledFromState": "PENDING", ... },
 *       "refundOutcome": { "status": "NO_PAYMENT" }
 *     }
 *   }
 *
 * ─── Failures ─────────────────────────────────────────────────────────────────
 *
 *   404 — Trade not found.
 *   409 — Trade is in a non-cancellable state (COMPLETED or CANCELLED).
 */
export class CancelTradeController {
  constructor(
    private readonly _cancelTrade: CancelTradeUseCase,
  ) {}

  async cancelTrade(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate path param ───────────────────────────────────────────
      const paramParsed = CancelTradeParamSchema.safeParse({
        tradeId: req.params['tradeId'],
      });

      if (!paramParsed.success) {
        const details = paramParsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid path parameter', details);
      }

      // ─── 2. Validate body ─────────────────────────────────────────────────
      const bodyParsed = CancelTradeBodySchema.safeParse(req.body);

      if (!bodyParsed.success) {
        const details = bodyParsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request body', details);
      }

      const { tradeId }                         = paramParsed.data;
      const { reason, walletId, reservationId } = bodyParsed.data;

      // ─── 3. Log start ─────────────────────────────────────────────────────
      req.log.info('Trade cancellation started', {
        tradeId,
        reason,
        walletId:      walletId      ?? null,
        reservationId: reservationId ?? null,
      });

      // ─── 4. Execute use case ──────────────────────────────────────────────
      const result = await this._cancelTrade.execute({
        tradeId,
        reason,
        walletId,
        reservationId,
      });

      // ─── 5. Map Result → HTTP response ────────────────────────────────────
      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };

        req.log.warn('Trade cancellation failed', {
          tradeId,
          code:    err.code,
          message: err.message,
        });

        res
          .status(err.httpStatus ?? 400)
          .json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      // Strip pendingEvents — domain events must never appear in HTTP responses.
      const { trade, refundOutcome } = result.value;

      // Ownership check: caller must be buyer or seller.
      assertOwnership(trade.buyerId, trade.sellerId);

      const httpResponse: HttpCancelTradeResponseDto = {
        trade: {
          tradeId:            trade.tradeId,
          state:              TradeState.CANCELLED,
          cancelledFromState: trade.cancelledFromState,
          reason:             trade.reason,
          buyerId:            trade.buyerId,
          sellerId:           trade.sellerId,
          cancelledAt:        trade.cancelledAt.toISOString(),
        },
        refundOutcome,
      };

      req.log.info('Trade cancelled', {
        tradeId:            httpResponse.trade.tradeId,
        cancelledFromState: httpResponse.trade.cancelledFromState,
        cancelledAt:        httpResponse.trade.cancelledAt,
        refundStatus:       httpResponse.refundOutcome.status,
      });

      res.status(200).json(ApiResponse.ok(httpResponse));
    } catch (err) {
      next(err);
    }
  }
}
