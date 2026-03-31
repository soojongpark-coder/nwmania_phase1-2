import { Request, Response, NextFunction } from 'express';
import { AppError } from '../../../shared/domain/exceptions/AppError';
import { ValidationException, RateLimitExceededException } from '../../../shared/domain/exceptions/ApplicationException';
import { ApiResponse } from '../../../shared/http/ApiResponse';
import { errorLogger } from '../../logging/ErrorLogger';

/**
 * Global Express error handler.
 *
 * Must be registered LAST in the middleware chain (after all routes and
 * other middleware). Express identifies it as an error handler because it
 * has exactly 4 parameters: (err, req, res, next).
 *
 * ─── How errors reach this handler ───────────────────────────────────────────
 *
 *   Synchronous routes: throw inside a route handler → Express catches it.
 *   Async routes:       must call next(err) explicitly, or use an asyncHandler
 *                       wrapper that calls next(err) on rejection.
 *   Middleware errors:  call next(err) from any middleware.
 *
 * ─── Response strategy ────────────────────────────────────────────────────────
 *
 *   AppError (known)    → use err.httpStatus + err.code + err.message
 *   Unknown error       → HTTP 500 with a safe generic message
 *
 *   In both cases the response body uses the standard ApiResponse envelope:
 *   { "success": false, "data": null, "error": { "code": "...", "message": "..." } }
 *
 * ─── Logging delegation ───────────────────────────────────────────────────────
 *
 *   All logging is delegated to ErrorLogger which:
 *     - Picks the correct log level (warn / error / fatal)
 *     - Includes stack traces only for infrastructure and unknown errors
 *     - Enriches every entry with correlationId + requestId from RequestContext
 *
 * ─── Security ─────────────────────────────────────────────────────────────────
 *
 *   Stack traces and raw error messages are NEVER sent to the client in
 *   production. Only the structured { code, message } shape is returned.
 *
 * @example
 * // Register in app.ts after all routes:
 * app.use(errorHandler);
 *
 * // Trigger from an async route handler:
 * router.post('/trades', async (req, res, next) => {
 *   try {
 *     const result = await tradeService.create(cmd);
 *     if (result.isFailure) return next(result.error);
 *     res.status(201).json(ApiResponse.ok(result.value));
 *   } catch (err) {
 *     next(err);
 *   }
 * });
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
): void {
  // Use the per-request child logger when available (has correlationId pre-bound).
  // Falls back to the root logger if the requestContext middleware was not reached.
  const contextLogger = req.log;

  // ─── Delegate logging to ErrorLogger ────────────────────────────────────
  errorLogger.log(err, contextLogger);

  // ─── Build the HTTP response ─────────────────────────────────────────────
  if (err instanceof AppError) {
    // Special case: ValidationException carries field-level details.
    if (err instanceof ValidationException) {
      res
        .status(err.httpStatus)
        .json(ApiResponse.error(err.code, err.message, err.details));
      return;
    }

    // Special case: RateLimitExceededException should set Retry-After header.
    if (err instanceof RateLimitExceededException) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
      res.status(err.httpStatus).json(ApiResponse.error(err.code, err.message));
      return;
    }

    // All other AppError subclasses — use their code and message directly.
    // The message is always safe to expose: it was written for the caller.
    res.status(err.httpStatus).json(ApiResponse.error(err.code, err.message));
    return;
  }

  // Unknown error — never expose internals.
  res.status(500).json(
    ApiResponse.error(
      'INTERNAL_SERVER_ERROR',
      'An unexpected error occurred. Please try again later.',
    ),
  );
}
