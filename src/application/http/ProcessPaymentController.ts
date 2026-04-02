import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { ProcessPaymentUseCase } from '../use-cases/ProcessPaymentUseCase';
import { ApiResponse } from '../../shared/http/ApiResponse';
import { ValidationException } from '../../shared/domain/exceptions/ApplicationException';
import { assertOwnership } from '../../infrastructure/auth/ownership-check';

/**
 * Schema for path param + body of the process-payment endpoint.
 *
 * paymentRequestId comes from the route param (:paymentRequestId).
 * walletId comes from the request body (required for MILEAGE; omit for EXTERNAL_PG).
 */
const ProcessPaymentSchema = z.object({
  paymentRequestId: z
    .string({ required_error: 'paymentRequestId is required' })
    .uuid('paymentRequestId must be a valid UUID'),
  walletId: z
    .string()
    .uuid('walletId must be a valid UUID')
    .optional(),
});

/**
 * ProcessPaymentController — HTTP adapter for the payment processing flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Merge the route param and body into a validated DTO.
 *   2. Log the start and outcome of the operation at appropriate levels.
 *   3. Call ProcessPaymentUseCase.
 *   4. Map Result → HTTP response using the ApiResponse envelope.
 *   5. Forward unexpected errors to the global error handler via next(err).
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Uses `req.log` — a child logger pre-bound with requestId + correlationId
 *   by the requestContext middleware. All log lines from this controller are
 *   automatically correlated to the originating HTTP request.
 *
 *   Success path logs at INFO with paymentId, tradeId, transactionId.
 *   Business failure (4xx) logs at WARN with error code + paymentRequestId.
 *   Infrastructure errors bubble to next(err) → global handler → logs at ERROR.
 */
export class ProcessPaymentController {
  constructor(
    private readonly _processUseCase: ProcessPaymentUseCase,
  ) {}

  /**
   * POST /api/v1/payments/:paymentRequestId/process
   *
   * For MILEAGE:
   *   Request body: { "walletId": "<uuid>" }
   *   → Reserves the buyer's wallet → charges (settles reservation) → moves
   *     trade to IN_ESCROW.
   *
   * For EXTERNAL_PG:
   *   Request body: {} (walletId not required)
   *   → Phase 1 stub charges immediately and moves trade to IN_ESCROW.
   *
   * Success (200):
   *   {
   *     "success": true,
   *     "data": {
   *       "payment": { "paymentId": "...", "status": "SUCCEEDED", "transactionId": "..." },
   *       "trade":   { "tradeId": "...", "state": "IN_ESCROW" },
   *       "reservation": { "walletId": "...", "reservationId": "..." }  // MILEAGE only
   *     }
   *   }
   *
   * Failure (404) — paymentRequestId not found:
   *   { "success": false, "data": null, "error": { "code": "NOT_FOUND", ... } }
   *
   * Failure (409) — payment not in PENDING or trade not in IN_PAYMENT:
   *   { "success": false, "data": null, "error": { "code": "PAYMENT_NOT_PROCESSABLE" | "TRADE_NOT_IN_PAYMENT", ... } }
   *
   * Failure (422) — wallet reservation rejected:
   *   { "success": false, "data": null, "error": { "code": "WALLET_RESERVATION_FAILED", ... } }
   *
   * Failure (402) — gateway returned FAILED:
   *   { "success": false, "data": null, "error": { "code": "PAYMENT_CHARGE_FAILED", ... } }
   */
  async processPayment(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate route param + body ───────────────────────────────────
      const parsed = ProcessPaymentSchema.safeParse({
        paymentRequestId: req.params['paymentRequestId'],
        walletId:         req.body?.walletId,
      });

      if (!parsed.success) {
        const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request', details);
      }

      const { paymentRequestId, walletId } = parsed.data;

      // ─── 2. Log start ─────────────────────────────────────────────────────
      req.log.info('Payment processing started', { paymentRequestId, walletId });

      // ─── 3. Execute use case ──────────────────────────────────────────────
      const result = await this._processUseCase.execute({ paymentRequestId, walletId });

      // ─── 4. Map Result → HTTP response ────────────────────────────────────
      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };

        req.log.warn('Payment processing failed', {
          paymentRequestId,
          code:    err.code,
          message: err.message,
        });

        res
          .status(err.httpStatus ?? 400)
          .json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      req.log.info('Payment approved — trade moved to IN_ESCROW', {
        paymentId:     result.value.payment.paymentId,
        transactionId: result.value.payment.transaction.transactionId,
        tradeId:       result.value.trade.tradeId,
        tradeState:    result.value.trade.state,
        reservationId: result.value.wallet?.reservationId,
      });

      // Ownership check: caller must be the trade's buyer.
      assertOwnership(result.value.trade.buyerId);

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }
}
