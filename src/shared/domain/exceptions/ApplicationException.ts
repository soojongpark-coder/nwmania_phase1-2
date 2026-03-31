import { AppError } from './AppError';

/**
 * Base class for application-layer exceptions.
 *
 * Raised when a use-case cannot proceed due to a known, expected condition
 * that is NOT a domain rule violation — e.g. the requested entity was not found,
 * the caller lacks permission, or the input is structurally malformed.
 *
 * These represent the "expected unhappy path" and are always surfaced as 4xx
 * responses. They are logged at WARN level, never at ERROR.
 *
 * ─── Responsibility boundary ────────────────────────────────────────────────
 *
 *   DomainException      → business invariant violated inside an aggregate
 *   ApplicationException → use-case pre/post condition not met
 *
 * Domain-specific application exceptions (e.g. TradeNotFoundError) live in
 * `<domain>/application/exceptions/` and extend ApplicationException.
 *
 * @example
 * // Throw from an application service when an aggregate cannot be loaded:
 * const trade = await this._tradeRepo.findById(cmd.tradeId);
 * if (!trade) throw new NotFoundException('Trade', cmd.tradeId);
 *
 * // Catch in a controller and map to HTTP:
 * if (result.isFailure) {
 *   const err = result.error;
 *   return res.status(err.httpStatus).json(ApiResponse.fromError(err));
 * }
 */
export abstract class ApplicationException extends AppError {
  readonly httpStatus: number = 400;
}

// ─────────────────────────────────────────────────────────────────────────────
// Concrete shared application exceptions.
//
// Keep these to cross-cutting concerns. Domain-specific exceptions belong in
// the domain's own application/exceptions/ folder.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The requested resource could not be found.
 *
 * HTTP 404 Not Found.
 *
 * @example
 * // In an application service:
 * const wallet = await this._walletRepo.findById(cmd.walletId);
 * if (!wallet) throw new NotFoundException('Wallet', cmd.walletId);
 *
 * // Produces message: 'Wallet not found: "wlt_abc123"'
 */
export class NotFoundException extends ApplicationException {
  readonly code = 'NOT_FOUND';
  readonly httpStatus = 404;

  constructor(resource: string, identifier: string) {
    super(`${resource} not found: "${identifier}"`);
  }
}

/**
 * The request payload is structurally or semantically invalid.
 *
 * HTTP 400 Bad Request.
 *
 * Carries field-level `details` so clients can highlight specific form fields.
 * Populate `details` from a Zod parse result or manual validation logic.
 *
 * @example
 * // From a Zod validation result in a controller:
 * const parsed = CreateTradeSchema.safeParse(req.body);
 * if (!parsed.success) {
 *   const details = parsed.error.flatten().fieldErrors as Record<string, string[]>;
 *   throw new ValidationException('Request body is invalid', details);
 * }
 *
 * // Produces JSON:
 * // {
 * //   "success": false,
 * //   "error": {
 * //     "code": "VALIDATION_ERROR",
 * //     "message": "Request body is invalid",
 * //     "details": { "amount": ["Expected number, received string"] }
 * //   }
 * // }
 */
export class ValidationException extends ApplicationException {
  readonly code = 'VALIDATION_ERROR';
  readonly httpStatus = 400;

  /** Field-level error details. Keys are field paths; values are error messages. */
  readonly details: Record<string, string[]>;

  constructor(message: string, details: Record<string, string[]> = {}) {
    super(message);
    this.details = details;
  }
}

/**
 * A resource with the given identity already exists or the requested
 * operation conflicts with the current state of the system.
 *
 * HTTP 409 Conflict.
 *
 * Use this for application-level duplicate/existence checks.
 * For optimistic-locking conflicts between concurrent writes, use
 * `ConcurrencyConflictException` (DomainException) instead.
 *
 * @example
 * // Prevent duplicate wallet creation:
 * const existing = await this._walletRepo.findByUserId(cmd.userId);
 * if (existing) throw new ConflictException('Wallet', cmd.userId);
 *
 * // Produces message: 'Wallet already exists for identifier "usr_xyz"'
 */
export class ConflictException extends ApplicationException {
  readonly code = 'CONFLICT';
  readonly httpStatus = 409;

  constructor(resource: string, identifier: string) {
    super(`${resource} already exists for identifier "${identifier}"`);
  }
}

/**
 * The caller is authenticated but not authorised to perform this operation.
 *
 * HTTP 403 Forbidden.
 *
 * @example
 * if (trade.sellerId !== currentUser.id) {
 *   throw new ForbiddenException('Only the trade seller can cancel this trade.');
 * }
 */
export class ForbiddenException extends ApplicationException {
  readonly code = 'FORBIDDEN';
  readonly httpStatus = 403;

  constructor(reason?: string) {
    super(reason ?? 'You are not authorised to perform this action.');
  }
}

/**
 * The caller is not authenticated.
 *
 * HTTP 401 Unauthorized.
 *
 * @example
 * // In an auth guard:
 * if (!req.user) throw new UnauthorizedException();
 */
export class UnauthorizedException extends ApplicationException {
  readonly code = 'UNAUTHORIZED';
  readonly httpStatus = 401;

  constructor(reason?: string) {
    super(reason ?? 'Authentication is required.');
  }
}

/**
 * The requested feature or endpoint is currently disabled.
 *
 * HTTP 503 Service Unavailable.
 *
 * Thrown by application services when a feature flag check fails.
 * This signals "not available right now" rather than "you cannot do this".
 *
 * @example
 * if (!this._flags.isEnabled(FeatureFlag.TRADE_ESCROW_ENABLED)) {
 *   throw new FeatureDisabledException('Trade escrow');
 * }
 *
 * // Produces message: 'Feature "Trade escrow" is currently disabled.'
 */
export class FeatureDisabledException extends ApplicationException {
  readonly code = 'FEATURE_DISABLED';
  readonly httpStatus = 503;

  constructor(featureName: string) {
    super(`Feature "${featureName}" is currently disabled.`);
  }
}

/**
 * The request rate limit has been exceeded.
 *
 * HTTP 429 Too Many Requests.
 *
 * @example
 * throw new RateLimitExceededException('payment-initiation', 60);
 * // Produces: 'Rate limit exceeded for "payment-initiation". Retry after 60 seconds.'
 */
export class RateLimitExceededException extends ApplicationException {
  readonly code = 'RATE_LIMIT_EXCEEDED';
  readonly httpStatus = 429;

  /** Seconds the caller should wait before retrying. */
  readonly retryAfterSeconds: number;

  constructor(operation: string, retryAfterSeconds: number) {
    super(
      `Rate limit exceeded for "${operation}". Retry after ${retryAfterSeconds} seconds.`,
    );
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
