import { Request, Response, NextFunction } from 'express';
import { GetWalletBalanceUseCase } from '../../application/use-cases/GetWalletBalanceUseCase';
import { GetWalletBalanceRequestSchema } from '../../application/dtos/GetWalletBalanceRequest.dto';
import { ApiResponse } from '../../../../shared/http/ApiResponse';
import { ValidationException } from '../../../../shared/domain/exceptions/ApplicationException';
import { assertOwnership } from '../../../../infrastructure/auth/ownership-check';

/**
 * WalletController — HTTP adapter for the Wallet domain.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse and validate the HTTP request path parameters (using Zod schema).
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
 *     (Future: extract `req.user.id` and verify wallet ownership once auth
 *     middleware is in place.)
 */
export class WalletController {
  constructor(
    private readonly _getWalletBalance: GetWalletBalanceUseCase,
  ) {}

  /**
   * GET /api/v1/wallets/:walletId/balance
   *
   * Returns the current available balance, reserved balance, and operational
   * status for the specified wallet.
   *
   * Path parameter:
   *   :walletId  — UUID v4 of the wallet (e.g. "550e8400-e29b-41d4-a716-446655440000")
   *
   * Success (200):
   *   {
   *     "success": true,
   *     "data": {
   *       "walletId":         "550e8400-...",
   *       "userId":           "usr_abc",
   *       "currency":         "KRW",
   *       "status":           "ACTIVE",
   *       "availableBalance": 40000,
   *       "reservedBalance":  10000,
   *       "totalBalance":     50000,
   *       "createdAt":        "2024-01-15T10:00:00.000Z",
   *       "updatedAt":        "2024-01-15T10:05:00.000Z"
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
   * Failure (404) — wallet not found:
   *   {
   *     "success": false,
   *     "data": null,
   *     "error": { "code": "NOT_FOUND", "message": "Wallet not found: \"...\"" }
   *   }
   */
  async getWalletBalance(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      // ─── 1. Validate the path parameter ─────────────────────────────────
      const parsed = GetWalletBalanceRequestSchema.safeParse({
        walletId: req.params['walletId'],
      });

      if (!parsed.success) {
        const details = parsed.error.flatten()
          .fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid path parameter', details);
      }

      // ─── 2. Execute the use case ─────────────────────────────────────────
      const result = await this._getWalletBalance.execute(parsed.data);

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

      // Ownership check: caller must be the wallet owner.
      assertOwnership(result.value.userId);

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }
}
