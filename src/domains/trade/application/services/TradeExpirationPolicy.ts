import { Trade }      from '../../domain/entities/Trade.entity';
import { TradeState } from '../../domain/enums/TradeState.enum';

/**
 * TradeExpirationPolicy — application-layer policy for trade payment-window
 * enforcement.
 *
 * ─── Responsibility ───────────────────────────────────────────────────────────
 *
 *   This policy encapsulates three related concerns:
 *
 *   1. Computing the expiry deadline at trade-creation time.
 *      `computeExpiresAt(createdAt)` is called by `CreateTradeFromListingUseCase`
 *      and the result is stored on the Trade via `Trade.create({ expiresAt })`.
 *
 *   2. Checking at expiry-job time whether a trade has actually passed its
 *      deadline.  `isExpired(trade, asOf)` is called by `ExpireTradeUseCase`
 *      before calling `trade.expire()`.
 *
 *   3. Declaring which states are eligible for automatic expiration.
 *      Only states where no funds have been captured are expirable:
 *        PENDING        — buyer never started payment
 *        IN_PAYMENT     — payment attempt in flight but not yet confirmed
 *        PAYMENT_FAILED — PSP returned failure; buyer did not retry in time
 *
 *      IN_ESCROW is deliberately excluded: funds are already captured.
 *      Releasing escrowed funds requires a different flow (dispute / cancel).
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `paymentWindowMs` defaults to `PAYMENT_WINDOW_MS` (30 minutes).
 *   Override in the constructor for testing or for different listing categories
 *   in future (e.g. auction vs. fixed-price may warrant different windows).
 *
 * ─── Atomicity note ───────────────────────────────────────────────────────────
 *
 *   This service is stateless and performs no I/O. It contains only pure
 *   business logic. All persistence is handled by `ExpireTradeUseCase`.
 *
 * @example
 * // At trade-creation time (CreateTradeFromListingUseCase):
 * const policy    = new TradeExpirationPolicy();
 * const expiresAt = policy.computeExpiresAt(new Date());
 * const trade     = Trade.create({ ..., expiresAt });
 *
 * @example
 * // At expiry-check time (ExpireTradeUseCase):
 * if (!policy.isExpirable(trade)) return Result.fail(new ConflictException(...));
 * if (!policy.isExpired(trade))   return Result.fail(new TradeNotExpiredException(...));
 * trade.expire(correlationId);
 */
export class TradeExpirationPolicy {
  /**
   * Default payment window: 30 minutes.
   *
   * Chosen to give buyers enough time to complete a standard payment flow
   * while preventing indefinite inventory reservation on high-demand listings.
   * Flash-sale or auction scenarios may use a shorter window.
   */
  static readonly PAYMENT_WINDOW_MS = 30 * 60 * 1_000; // 30 minutes

  /**
   * Trade states that are eligible for automatic expiration.
   *
   * Only pre-escrow states where no funds have been captured are included.
   * Once funds enter escrow (IN_ESCROW), the trade must be resolved through
   * the dispute or manual-cancel flow — not automatic expiry.
   */
  static readonly EXPIRABLE_STATES: ReadonlySet<TradeState> = new Set([
    TradeState.PENDING,
    TradeState.IN_PAYMENT,
    TradeState.PAYMENT_FAILED,
  ]);

  /**
   * @param _paymentWindowMs  Window in milliseconds. Defaults to `PAYMENT_WINDOW_MS`.
   */
  constructor(
    private readonly _paymentWindowMs: number = TradeExpirationPolicy.PAYMENT_WINDOW_MS,
  ) {}

  // ─── Public API ─────────────────────────────────────────────────────────────

  /**
   * Compute the expiry deadline for a trade created at `createdAt`.
   *
   * Call this at trade-creation time to produce the `expiresAt` value that is
   * stored on the Trade aggregate and persisted to the DB.
   *
   * @param createdAt  The instant the trade was created (`trade.createdAt`).
   * @returns          A Date exactly `paymentWindowMs` after `createdAt`.
   *
   * @example
   * const expiresAt = policy.computeExpiresAt(trade.createdAt);
   * // If trade.createdAt = 2026-04-01T12:00:00Z and window = 30 min:
   * // expiresAt          = 2026-04-01T12:30:00Z
   */
  computeExpiresAt(createdAt: Date): Date {
    return new Date(createdAt.getTime() + this._paymentWindowMs);
  }

  /**
   * Return `true` when the trade's payment deadline has passed.
   *
   * A trade with no `expiresAt` (e.g. a manually created trade not associated
   * with a listing) is never automatically expirable — returns `false`.
   *
   * @param trade  The trade to evaluate.
   * @param asOf   Reference timestamp. Defaults to `new Date()` (current time).
   *               Inject a fixed timestamp in tests for deterministic behaviour.
   *
   * @example
   * // In a background job:
   * const now = new Date();
   * if (policy.isExpired(trade, now)) { await expireUseCase.execute({ tradeId: trade.id.value }); }
   */
  isExpired(trade: Trade, asOf: Date = new Date()): boolean {
    const { expiresAt } = trade;
    if (!expiresAt) return false;
    return asOf.getTime() >= expiresAt.getTime();
  }

  /**
   * Return `true` when the trade's current state can legally transition to
   * `CANCELLED_EXPIRED` (i.e. it is in `EXPIRABLE_STATES`).
   *
   * Callers should check this before calling `isExpired` to give a clean,
   * actionable error message when the trade is already terminal or in escrow.
   *
   * @example
   * if (!policy.isExpirable(trade)) {
   *   return Result.fail(new ConflictException('Trade', `${trade.id.value} is not in an expirable state`));
   * }
   */
  isExpirable(trade: Trade): boolean {
    return TradeExpirationPolicy.EXPIRABLE_STATES.has(trade.state);
  }

  /**
   * Expose the configured window duration for observability / logging.
   */
  get paymentWindowMs(): number {
    return this._paymentWindowMs;
  }
}
