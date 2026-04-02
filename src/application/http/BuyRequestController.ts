import { Request, Response, NextFunction } from 'express';
import { InitiateBuyRequestUseCase } from '../use-cases/InitiateBuyRequestUseCase';
import { InitiateBuyRequestSchema } from '../dtos/InitiateBuyRequestRequest.dto';
import { ApiResponse } from '../../shared/http/ApiResponse';
import { ValidationException } from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext } from '../../infrastructure/context/RequestContext';

/**
 * BuyRequestController — HTTP adapter for the cross-domain buy request flow.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse and validate the request body via Zod.
 *   2. Forward the validated DTO to InitiateBuyRequestUseCase.
 *   3. Map the Result to an HTTP response using the ApiResponse envelope.
 *   4. Forward unexpected errors to the global error handler via next(err).
 *
 * ─── What this controller does NOT do ────────────────────────────────────────
 *
 *   - No business logic.
 *   - No direct repository access.
 *   - No domain event dispatching.
 *   - No authentication/authorisation (Phase 2: extract buyerId from JWT).
 *
 * ─── Authentication note ──────────────────────────────────────────────────────
 *
 *   Phase 1: buyerId is accepted from the request body for testing without auth.
 *   Phase 2: replace req.body.buyerId with req.user.id (JWT middleware) and
 *            remove buyerId from InitiateBuyRequestSchema.
 *
 * ─── Idempotency header (Phase 2) ────────────────────────────────────────────
 *
 *   Phase 2: accept the idempotency key from the Idempotency-Key header
 *   (Stripe-style) rather than the body:
 *
 *     const rawKey = req.headers['idempotency-key'];
 *     if (!rawKey || typeof rawKey !== 'string') {
 *       throw new ValidationException('Missing Idempotency-Key header', {});
 *     }
 *
 *   For Phase 1, the key is included in the body to simplify testing.
 */
export class BuyRequestController {
  constructor(
    private readonly _initiateUseCase: InitiateBuyRequestUseCase,
  ) {}

  /**
   * POST /api/v1/buy-requests
   *
   * Initiates a buy request: creates a Trade in IN_PAYMENT state and a
   * PaymentRequest in PENDING state, linked together.
   *
   * Request body:
   *   {
   *     "buyerId":        "usr_buyer",
   *     "sellerId":       "usr_seller",
   *     "tradeType":      "ITEM_FOR_CASH",
   *     "amount":         50000,
   *     "currency":       "KRW",
   *     "paymentMethod":  "MILEAGE",
   *     "idempotencyKey": "client-uuid-v4"
   *   }
   *
   * Success (201):
   *   {
   *     "success": true,
   *     "data": {
   *       "trade": {
   *         "tradeId":   "...",
   *         "state":     "IN_PAYMENT",
   *         "tradeType": "ITEM_FOR_CASH",
   *         "buyerId":   "usr_buyer",
   *         "sellerId":  "usr_seller",
   *         "createdAt": "2024-01-15T10:00:00.000Z"
   *       },
   *       "payment": {
   *         "paymentId":     "...",
   *         "status":        "PENDING",
   *         "paymentMethod": "MILEAGE",
   *         "amount":        50000,
   *         "currency":      "KRW",
   *         "createdAt":     "2024-01-15T10:00:00.000Z"
   *       }
   *     }
   *   }
   *
   * Idempotency replay (200):
   *   Same shape as 201 but returned from the cache. The HTTP status is 200
   *   to signal "already processed" vs "newly created".
   *
   * Failure (400) — validation error:
   *   { "success": false, "data": null, "error": { "code": "VALIDATION_ERROR", ... } }
   *
   * Failure (409) — duplicate: active trade pair OR in-flight idempotency key:
   *   { "success": false, "data": null, "error": { "code": "CONFLICT" | "DUPLICATE_PAYMENT_REQUEST", ... } }
   */
  async initiateBuyRequest(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate request body ────────────────────────────────────────
      const parsed = InitiateBuyRequestSchema.safeParse(req.body);

      if (!parsed.success) {
        const details = parsed.error.flatten()
          .fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request body', details);
      }

      // ─── 1b. Override buyerId from authenticated session ───────────────
      const authenticatedUserId = RequestContext.getUserId();
      const requestData = {
        ...parsed.data,
        buyerId: authenticatedUserId ?? parsed.data.buyerId,
      };

      req.log.info('Initiating buy request', {
        buyerId:       requestData.buyerId,
        sellerId:      requestData.sellerId,
        tradeType:     requestData.tradeType,
        paymentMethod: requestData.paymentMethod,
      });

      // ─── 2. Execute use case ─────────────────────────────────────────────
      const result = await this._initiateUseCase.execute(requestData);

      // ─── 3. Map Result to HTTP response ──────────────────────────────────
      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };

        req.log.warn('Buy request initiation failed', {
          code:    err.code,
          message: err.message,
        });

        res
          .status(err.httpStatus ?? 400)
          .json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      req.log.info('Buy request created — trade IN_PAYMENT, payment PENDING', {
        tradeId:    result.value.trade.tradeId,
        paymentId:  result.value.payment.paymentId,
        tradeState: result.value.trade.state,
      });

      res.status(201).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }
}
