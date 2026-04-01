import { Trade }              from '../../domains/trade/domain/entities/Trade.entity';
import { TradeState }         from '../../domains/trade/domain/enums/TradeState.enum';
import { ITimeoutPolicy, TimeoutCheckResult } from './ITimeoutPolicy';

/**
 * States eligible for payment timeout.
 * A trade can time out only while waiting for payment to succeed.
 */
const ELIGIBLE_STATES: ReadonlySet<TradeState> = new Set([
  TradeState.PENDING,
  TradeState.IN_PAYMENT,
  TradeState.PAYMENT_FAILED,
]);

/**
 * PaymentTimeoutPolicy — expires trades that have been waiting for
 * payment beyond the configured window.
 *
 * Default window: 30 minutes from trade creation.
 *
 * When timed out, the trade should transition to CANCELLED_EXPIRED
 * via Trade.expire(). This policy does NOT call expire() itself —
 * the job runner / use case does.
 */
export class PaymentTimeoutPolicy implements ITimeoutPolicy<Trade> {
  readonly policyName = 'payment_timeout';

  /** Default: 30 minutes. */
  static readonly DEFAULT_WINDOW_MS = 30 * 60 * 1_000;

  private readonly _windowMs: number;

  constructor(windowMs: number = PaymentTimeoutPolicy.DEFAULT_WINDOW_MS) {
    this._windowMs = windowMs;
  }

  get windowMs(): number {
    return this._windowMs;
  }

  computeDeadline(trade: Trade): Date | undefined {
    // Use the trade's explicit expiresAt if set; otherwise compute from creation.
    if (trade.expiresAt) return trade.expiresAt;
    return new Date(trade.createdAt.getTime() + this._windowMs);
  }

  check(trade: Trade, asOf: Date = new Date()): TimeoutCheckResult {
    if (trade.isTerminal) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade is in terminal state ${trade.state}` };
    }

    if (!ELIGIBLE_STATES.has(trade.state)) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade state ${trade.state} is not eligible for payment timeout` };
    }

    const deadline = this.computeDeadline(trade)!;
    const diff     = asOf.getTime() - deadline.getTime();

    if (diff >= 0) {
      return { status: 'TIMED_OUT', deadlineAt: deadline, elapsedMs: diff };
    }

    return { status: 'NOT_YET', deadlineAt: deadline, remainingMs: Math.abs(diff) };
  }
}
