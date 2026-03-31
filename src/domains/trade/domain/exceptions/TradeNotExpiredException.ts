import { DomainException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * Thrown by ExpireTradeUseCase when the trade's expiry deadline has not yet
 * been reached (i.e. the payment window is still open).
 *
 * HTTP status: 422 Unprocessable Entity (from DomainException base).
 *
 * ─── When this is thrown ──────────────────────────────────────────────────────
 *
 *   The use case performs a pre-check before calling `trade.expire()`:
 *
 *     if (!policy.isExpired(trade, now)) → TradeNotExpiredException
 *
 *   This prevents background jobs or API callers from prematurely expiring a
 *   trade while the buyer still has time to complete payment.
 *
 * ─── Recovery ─────────────────────────────────────────────────────────────────
 *
 *   The caller should wait until `trade.expiresAt` has passed and retry.
 *   `expiresAt` is included in the error payload so the caller knows exactly
 *   when the window closes.
 *
 * @example
 * throw new TradeNotExpiredException('trd_abc', new Date('2026-04-01T12:30:00Z'));
 * // → { code: 'TRADE_NOT_EXPIRED', httpStatus: 422,
 * //     message: 'Trade "trd_abc" cannot be expired …' }
 */
export class TradeNotExpiredException extends DomainException {
  readonly code = 'TRADE_NOT_EXPIRED';

  /**
   * The expiry deadline that has not yet been reached.
   * `undefined` when the trade was created without an expiry window — in that
   * case automatic expiration is never applicable.
   */
  readonly expiresAt: Date | undefined;

  constructor(tradeId: string, expiresAt?: Date) {
    const windowNote = expiresAt
      ? `until ${expiresAt.toISOString()}`
      : '(no expiry window is configured for this trade)';
    super(
      `Trade "${tradeId}" cannot be expired: the payment window does not close ${windowNote}`,
    );
    this.expiresAt = expiresAt;
  }
}
