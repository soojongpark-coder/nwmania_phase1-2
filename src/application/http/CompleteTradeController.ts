import { Request, Response, NextFunction } from 'express';
import { z }                               from 'zod';
import { CompleteTradeUseCase }            from '../use-cases/CompleteTradeUseCase';
import { ApiResponse }                     from '../../shared/http/ApiResponse';
import { ValidationException }             from '../../shared/domain/exceptions/ApplicationException';
import { TradeState }                      from '../../domains/trade/domain/enums/TradeState.enum';
import { ReservationStatus }               from '../../domains/wallet/domain/enums/ReservationStatus.enum';
import { assertOwnership }                from '../../infrastructure/auth/ownership-check';

// ─── Request schema ───────────────────────────────────────────────────────────

/**
 * Path param carries the tradeId; body carries the wallet context.
 *
 * Keeping walletId + reservationId in the body (not the URL) because:
 *   - They are not part of the resource identity.
 *   - They should not appear in access logs or proxy caches.
 *   - They may be absent in future split-payment flows (Phase 2).
 */
const CompleteTradeBodySchema = z.object({
  reservationId: z
    .string({ required_error: 'reservationId is required' })
    .uuid('reservationId must be a valid UUID'),
  walletId: z
    .string({ required_error: 'walletId is required' })
    .uuid('walletId must be a valid UUID'),
});

const CompleteTradeParamSchema = z.object({
  tradeId: z
    .string({ required_error: 'tradeId is required' })
    .uuid('tradeId must be a valid UUID'),
});

// ─── HTTP response type ───────────────────────────────────────────────────────

/**
 * HTTP-facing response for POST /api/v1/trades/:tradeId/complete.
 *
 * This type intentionally strips `pendingEvents` from the internal
 * `CompleteTradeResponseDto` — domain events are an implementation detail and
 * must never be serialised to an HTTP client.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   trade.completedAt  — ISO 8601 timestamp confirming when COMPLETED was entered.
 *   settlement         — Full wallet settlement context:
 *                          reservationId  — the reservation that was committed
 *                          settledAmount  — amount permanently deducted
 *                          availableBalanceAfter / reservedBalanceAfter — post-settlement
 *                          settledAt      — ISO 8601, when the reservation was settled
 */
export interface HttpCompleteTradeResponseDto {
  trade: {
    readonly tradeId:     string;
    /** Always COMPLETED on this path. */
    readonly state:       TradeState.COMPLETED;
    readonly buyerId:     string;
    readonly sellerId:    string;
    /** ISO 8601 */
    readonly completedAt: string;
  };
  settlement: {
    readonly walletId:              string;
    readonly reservationId:         string;
    /** Always SETTLED on this path. */
    readonly status:                ReservationStatus.SETTLED;
    readonly settledAmount:         number;
    readonly currency:              string;
    /** Buyer's available balance immediately after settlement (unchanged — funds left wallet). */
    readonly availableBalanceAfter: number;
    /** Buyer's reserved balance immediately after settlement (decreased by settled amount). */
    readonly reservedBalanceAfter:  number;
    /** ISO 8601 */
    readonly settledAt:             string;
  };
}

// ─── Controller ───────────────────────────────────────────────────────────────

/**
 * CompleteTradeController — HTTP adapter for the trade completion flow.
 *
 * ─── Endpoint ─────────────────────────────────────────────────────────────────
 *
 *   POST /api/v1/trades/:tradeId/complete
 *
 * ─── What this call does ──────────────────────────────────────────────────────
 *
 *   1. Validates the trade is IN_ESCROW.
 *   2. Settles (commits) the wallet reservation — permanently deducts the
 *      reserved amount from the buyer's wallet.
 *   3. Transitions the trade to COMPLETED (terminal).
 *   4. Fires the TradeCompletionApplicationEvent for downstream notification.
 *
 * ─── Request ──────────────────────────────────────────────────────────────────
 *
 *   Path:  :tradeId        — UUID of the trade to complete.
 *   Body:  reservationId   — UUID of the wallet reservation to settle.
 *          walletId        — UUID of the buyer's wallet.
 *
 * ─── Success (200) ────────────────────────────────────────────────────────────
 *
 *   {
 *     "success": true,
 *     "data": {
 *       "trade": {
 *         "tradeId":     "...",
 *         "state":       "COMPLETED",
 *         "buyerId":     "usr_buyer",
 *         "sellerId":    "usr_seller",
 *         "completedAt": "2024-01-15T10:10:00.000Z"
 *       },
 *       "settlement": {
 *         "walletId":              "...",
 *         "reservationId":         "...",
 *         "status":                "SETTLED",
 *         "settledAmount":         50000,
 *         "currency":              "KRW",
 *         "availableBalanceAfter": 150000,
 *         "reservedBalanceAfter":  0,
 *         "settledAt":             "2024-01-15T10:10:00.001Z"
 *       }
 *     }
 *   }
 *
 * ─── Failures ─────────────────────────────────────────────────────────────────
 *
 *   404 — Trade not found.
 *   409 — Trade is not IN_ESCROW (already completed, cancelled, or in wrong state).
 *   422 — Wallet settlement failed (reservation not found or already settled).
 */
export class CompleteTradeController {
  constructor(
    private readonly _completeTrade: CompleteTradeUseCase,
  ) {}

  async completeTrade(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate path param ───────────────────────────────────────────
      const paramParsed = CompleteTradeParamSchema.safeParse({
        tradeId: req.params['tradeId'],
      });

      if (!paramParsed.success) {
        const details = paramParsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid path parameter', details);
      }

      // ─── 2. Validate body ─────────────────────────────────────────────────
      const bodyParsed = CompleteTradeBodySchema.safeParse(req.body);

      if (!bodyParsed.success) {
        const details = bodyParsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request body', details);
      }

      const { tradeId }                  = paramParsed.data;
      const { reservationId, walletId }  = bodyParsed.data;

      // ─── 3. Log start ─────────────────────────────────────────────────────
      req.log.info('Trade completion started', { tradeId, walletId, reservationId });

      // ─── 4. Execute use case ──────────────────────────────────────────────
      const result = await this._completeTrade.execute({
        tradeId,
        reservationId,
        walletId,
      });

      // ─── 5. Map Result → HTTP response ────────────────────────────────────
      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };

        req.log.warn('Trade completion failed', {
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
      const { trade, settlement } = result.value;

      // Ownership check: caller must be buyer or seller.
      assertOwnership(trade.buyerId, trade.sellerId);

      const httpResponse: HttpCompleteTradeResponseDto = {
        trade: {
          tradeId:     trade.tradeId,
          state:       TradeState.COMPLETED,
          buyerId:     trade.buyerId,
          sellerId:    trade.sellerId,
          completedAt: trade.completedAt.toISOString(),
        },
        settlement: {
          walletId:              settlement.walletId,
          reservationId:         settlement.reservationId,
          status:                ReservationStatus.SETTLED,
          settledAmount:         settlement.settledAmount,
          currency:              settlement.currency,
          availableBalanceAfter: settlement.availableBalanceAfter,
          reservedBalanceAfter:  settlement.reservedBalanceAfter,
          settledAt:             settlement.settledAt,
        },
      };

      req.log.info('Trade completed — reservation settled', {
        tradeId:               httpResponse.trade.tradeId,
        completedAt:           httpResponse.trade.completedAt,
        reservationId:         httpResponse.settlement.reservationId,
        settledAmount:         httpResponse.settlement.settledAmount,
        currency:              httpResponse.settlement.currency,
        reservedBalanceAfter:  httpResponse.settlement.reservedBalanceAfter,
      });

      res.status(200).json(ApiResponse.ok(httpResponse));
    } catch (err) {
      next(err);
    }
  }
}
