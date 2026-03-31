import { Request, Response, NextFunction } from 'express';
import { z }                               from 'zod';
import { ApiResponse }                     from '../../../shared/http/ApiResponse';
import { ValidationException }             from '../../../shared/domain/exceptions/ApplicationException';
import { GetAdminTradeDetailUseCase }       from '../use-cases/GetAdminTradeDetailUseCase';
import { GetAdminPaymentDetailUseCase }     from '../use-cases/GetAdminPaymentDetailUseCase';
import { GetAdminWalletDetailUseCase }      from '../use-cases/GetAdminWalletDetailUseCase';
import { GetAdminReservationDetailUseCase } from '../use-cases/GetAdminReservationDetailUseCase';

// ─── Validation schemas ───────────────────────────────────────────────────────

const TradeParamSchema = z.object({
  tradeId: z
    .string({ required_error: 'tradeId is required' })
    .uuid('tradeId must be a valid UUID'),
});

const PaymentParamSchema = z.object({
  paymentRequestId: z
    .string({ required_error: 'paymentRequestId is required' })
    .uuid('paymentRequestId must be a valid UUID'),
});

const WalletQuerySchema = z.object({
  userId: z
    .string({ required_error: 'userId is required' })
    .min(1, 'userId must not be empty'),
  currency: z
    .string({ required_error: 'currency is required' })
    .min(1, 'currency must not be empty')
    .max(10, 'currency code must be at most 10 characters'),
});

const ReservationParamSchema = z.object({
  referenceId: z
    .string({ required_error: 'referenceId is required' })
    .min(1, 'referenceId must not be empty'),
});

// ─── Controller ───────────────────────────────────────────────────────────────

/**
 * AdminController — read-only HTTP adapter for Phase 1 operational endpoints.
 *
 * ─── Responsibilities ────────────────────────────────────────────────────────
 *
 *   1. Validate and parse path params / query strings using Zod.
 *   2. Log the start and outcome of every lookup at appropriate levels.
 *   3. Invoke the corresponding read use case.
 *   4. Map Result<T> → HTTP response via the ApiResponse envelope.
 *   5. Forward unexpected errors to the global error handler via next(err).
 *
 * ─── Logging ────────────────────────────────────────────────────────────────
 *
 *   Uses `req.log` — the child logger pre-bound with requestId + correlationId
 *   by the requestContext middleware. All lines are automatically correlated to
 *   the originating HTTP request.
 *
 *   Success     → INFO  with primary identifier(s).
 *   Not found   → WARN  with error code + lookup key.
 *   Infra error → forwarded via next(err) → global handler → ERROR.
 *
 * ─── Access control ─────────────────────────────────────────────────────────
 *
 *   Phase 1: no auth middleware. These endpoints are intended for internal /
 *   operator use only. Add an auth guard at the router level for Phase 2.
 */
export class AdminController {
  constructor(
    private readonly _getTradeUseCase:       GetAdminTradeDetailUseCase,
    private readonly _getPaymentUseCase:     GetAdminPaymentDetailUseCase,
    private readonly _getWalletUseCase:      GetAdminWalletDetailUseCase,
    private readonly _getReservationUseCase: GetAdminReservationDetailUseCase,
  ) {}

  // ─── GET /api/v1/admin/trades/:tradeId ──────────────────────────────────────

  /**
   * Returns a Trade record with reconstructed state history.
   *
   * Success (200):
   *   { "success": true, "data": AdminTradeDetailDto }
   *
   * Failure (404) — tradeId not found:
   *   { "success": false, "data": null, "error": { "code": "NOT_FOUND", ... } }
   *
   * Failure (400) — tradeId is not a valid UUID:
   *   { "success": false, "data": null, "error": { "code": "VALIDATION_ERROR", ... } }
   */
  async getTradeDetail(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const parsed = TradeParamSchema.safeParse({ tradeId: req.params['tradeId'] });

      if (!parsed.success) {
        const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request', details);
      }

      const { tradeId } = parsed.data;

      req.log.info('Admin trade lookup started', { tradeId });

      const result = await this._getTradeUseCase.execute({ tradeId });

      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };
        req.log.warn('Admin trade lookup failed', { tradeId, code: err.code, message: err.message });
        res.status(err.httpStatus ?? 400).json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      req.log.info('Admin trade lookup succeeded', {
        tradeId:   result.value.tradeId,
        state:     result.value.state,
        isTerminal: result.value.isTerminal,
      });

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }

  // ─── GET /api/v1/admin/payments/:paymentRequestId ───────────────────────────

  /**
   * Returns a PaymentRequest record with its full transaction history.
   *
   * Success (200):
   *   { "success": true, "data": AdminPaymentDetailDto }
   *
   * Failure (404) — paymentRequestId not found:
   *   { "success": false, "data": null, "error": { "code": "NOT_FOUND", ... } }
   */
  async getPaymentDetail(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const parsed = PaymentParamSchema.safeParse({
        paymentRequestId: req.params['paymentRequestId'],
      });

      if (!parsed.success) {
        const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request', details);
      }

      const { paymentRequestId } = parsed.data;

      req.log.info('Admin payment lookup started', { paymentRequestId });

      const result = await this._getPaymentUseCase.execute({ paymentRequestId });

      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };
        req.log.warn('Admin payment lookup failed', {
          paymentRequestId,
          code:    err.code,
          message: err.message,
        });
        res.status(err.httpStatus ?? 400).json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      req.log.info('Admin payment lookup succeeded', {
        paymentId:    result.value.paymentId,
        status:       result.value.status,
        attemptCount: result.value.attemptCount,
        isTerminal:   result.value.isTerminal,
      });

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }

  // ─── GET /api/v1/admin/wallets/users/:userId?currency=KRW ───────────────────

  /**
   * Returns wallet balance, ledger entries, and reservations for a user.
   *
   * Query params:
   *   currency  — ISO 4217 code (e.g. KRW). Required.
   *
   * Success (200):
   *   { "success": true, "data": AdminWalletDetailDto }
   *
   * Failure (404) — no wallet found for (userId, currency):
   *   { "success": false, "data": null, "error": { "code": "NOT_FOUND", ... } }
   */
  async getWalletDetail(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const parsed = WalletQuerySchema.safeParse({
        userId:   req.params['userId'],
        currency: req.query['currency'],
      });

      if (!parsed.success) {
        const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request', details);
      }

      const { userId, currency } = parsed.data;

      req.log.info('Admin wallet lookup started', { userId, currency });

      const result = await this._getWalletUseCase.execute({ userId, currency });

      if (result.isFailure) {
        const err = result.error as Error & { httpStatus?: number; code?: string };
        req.log.warn('Admin wallet lookup failed', {
          userId,
          currency,
          code:    err.code,
          message: err.message,
        });
        res.status(err.httpStatus ?? 400).json(ApiResponse.error(err.code ?? 'ERROR', err.message));
        return;
      }

      req.log.info('Admin wallet lookup succeeded', {
        walletId:               result.value.walletId,
        status:                 result.value.status,
        availableBalance:       result.value.availableBalance,
        reservedBalance:        result.value.reservedBalance,
        activeReservationCount: result.value.activeReservationCount,
        ledgerEntryCount:       result.value.ledgerEntries.length,
      });

      res.status(200).json(ApiResponse.ok(result.value));
    } catch (err) {
      next(err);
    }
  }

  // ─── GET /api/v1/admin/reservations/:referenceId ────────────────────────────

  /**
   * Returns all wallet reservations associated with a given referenceId.
   *
   * In normal operation exactly one ACTIVE reservation is expected. Multiple
   * results signal retries, orphaned holds, or reconciliation issues.
   *
   * An empty result (total: 0) is valid and NOT a 404 — the referenced trade
   * may have used external PG only (no wallet reservation required).
   *
   * Success (200):
   *   { "success": true, "data": AdminReservationDetailDto }
   */
  async getReservationDetail(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const parsed = ReservationParamSchema.safeParse({
        referenceId: req.params['referenceId'],
      });

      if (!parsed.success) {
        const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
        throw new ValidationException('Invalid request', details);
      }

      const { referenceId } = parsed.data;

      req.log.info('Admin reservation lookup started', { referenceId });

      const result = await this._getReservationUseCase.execute({ referenceId });

      // This use case never returns a failure — an empty list is a valid result.
      // The cast below is a safe unwrap.
      const dto = result.value;

      req.log.info('Admin reservation lookup succeeded', {
        referenceId,
        total: dto.total,
      });

      res.status(200).json(ApiResponse.ok(dto));
    } catch (err) {
      next(err);
    }
  }
}
