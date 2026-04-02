import { Request, Response, NextFunction } from 'express';
import { CreateTradeUseCase } from '../../application/use-cases/CreateTradeUseCase';
import { GetTradeUseCase } from '../../application/use-cases/GetTradeUseCase';
import {
  CreateTradeRequestSchema,
} from '../../application/dtos/CreateTradeRequest.dto';
import { GetTradeRequestSchema } from '../../application/dtos/GetTradeRequest.dto';
import { ApiResponse } from '../../../../shared/http/ApiResponse';
import { ValidationException } from '../../../../shared/domain/exceptions/ApplicationException';
import { RequestContext } from '../../../../infrastructure/context/RequestContext';
import { assertOwnership } from '../../../../infrastructure/auth/ownership-check';

/**
 * TradeController — HTTP adapter for the Trade domain.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse and validate the HTTP request body (using Zod schema).
 *   2. Map validated input to the use case request DTO.
 *   3. Call the appropriate use case.
 *   4. Map the Result to an HTTP response using the ApiResponse envelope.
 *   5. Forward unexpected errors to the global error handler via next(err).
 *
 * ─── What this controller does NOT do ────────────────────────────────────────
 *
 *   - No business logic.
 *   - No direct repository access.
 *   - No domain model references beyond the DTO types.
 *   - No authentication/authorisation — that is handled by middleware.
 *     (Future: extract `req.user.id` for the buyerId once auth is in place.)
 *
 * ─── Authentication note ──────────────────────────────────────────────────────
 *
 *   In Phase 1, `buyerId` is accepted from the request body to allow testing
 *   without an auth layer. In Phase 2, replace `req.body.buyerId` with
 *   `req.user.id` (populated by JWT middleware) and remove it from the schema.
 */
export class TradeController {
  constructor(
    private readonly _createTrade: CreateTradeUseCase,
    private readonly _getTrade: GetTradeUseCase,
  ) {}

  /**
   * POST /api/v1/trades
   *
   * Creates a new trade between a buyer and a seller.
   *
   * Request body:
   *   {
   *     "buyerId":   "usr_abc",
   *     "sellerId":  "usr_xyz",
   *     "tradeType": "ITEM_FOR_CASH"
   *   }
   *
   * Success (201):
   *   {
   *     "success": true,
   *     "data": {
   *       "tradeId":   "550e8400-...",
   *       "state":     "PENDING",
   *       "tradeType": "ITEM_FOR_CASH",
   *       "buyerId":   "usr_abc",
   *       "sellerId":  "usr_xyz",
   *       "createdAt": "2024-01-15T10:00:00.000Z"
   *     }
   *   }
   *
   * Failure (400) — validation error:
   *   {
   *     "success": false,
   *     "data": null,
   *     "error": {
   *       "code": "VALIDATION_ERROR",
   *       "message": "Invalid request body",
   *       "details": { "tradeType": ["Invalid enum value"] }
   *     }
   *   }
   *
   * Failure (409) — active trade already exists between these users:
   *   {
   *     "success": false,
   *     "data": null,
   *     "error": { "code": "CONFLICT", "message": "Trade already exists for identifier ..." }
   *   }
   */
  async createTrade(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Parse and validate the request body ──────────────────────────
      const parsed = CreateTradeRequestSchema.safeParse(req.body);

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

      // ─── 2. Execute the use case ─────────────────────────────────────────
      const result = await this._createTrade.execute(requestData);

      // ─── 3. Map Result to HTTP response ──────────────────────────────────
      if (result.isFailure) {
        const err = result.error;
        res
          .status((err as { httpStatus?: number }).httpStatus ?? 400)
          .json(ApiResponse.error(
            (err as { code?: string }).code ?? 'ERROR',
            err.message,
          ));
        return;
      }

      res.status(201).json(ApiResponse.ok(result.value));
    } catch (err) {
      // Forward to the global error handler (errorHandler middleware).
      next(err);
    }
  }

  /**
   * GET /api/v1/trades/:id
   *
   * Fetches a single trade by ID and returns its current state and basic info.
   *
   * Path parameter:
   *   :id  — UUID v4 of the trade (e.g. "550e8400-e29b-41d4-a716-446655440000")
   *
   * Success (200):
   *   {
   *     "success": true,
   *     "data": {
   *       "tradeId":    "550e8400-...",
   *       "state":      "IN_ESCROW",
   *       "isTerminal": false,
   *       "tradeType":  "ITEM_FOR_CASH",
   *       "buyerId":    "usr_abc",
   *       "sellerId":   "usr_xyz",
   *       "createdAt":  "2024-01-15T10:00:00.000Z",
   *       "updatedAt":  "2024-01-15T10:05:00.000Z"
   *     }
   *   }
   *
   * Failure (400) — invalid UUID format:
   *   {
   *     "success": false,
   *     "data": null,
   *     "error": { "code": "VALIDATION_ERROR", "message": "Invalid path parameter" }
   *   }
   *
   * Failure (404) — trade not found:
   *   {
   *     "success": false,
   *     "data": null,
   *     "error": { "code": "NOT_FOUND", "message": "Trade not found: \"...\"" }
   *   }
   */
  async getTrade(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate the path parameter ─────────────────────────────────
      const parsed = GetTradeRequestSchema.safeParse({ tradeId: req.params['id'] });

      if (!parsed.success) {
        const details = parsed.error.flatten()
          .fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid path parameter', details);
      }

      // ─── 2. Execute the use case ─────────────────────────────────────────
      const result = await this._getTrade.execute(parsed.data);

      // ─── 3. Map Result to HTTP response ──────────────────────────────────
      if (result.isFailure) {
        const err = result.error;
        res
          .status((err as { httpStatus?: number }).httpStatus ?? 400)
          .json(ApiResponse.error(
            (err as { code?: string }).code ?? 'ERROR',
            err.message,
          ));
        return;
      }

      // ─── 3b. Ownership check: caller must be buyer or seller ────────────
      assertOwnership(result.value.buyerId, result.value.sellerId);

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }
}
