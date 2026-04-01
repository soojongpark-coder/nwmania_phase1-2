import { Trade }              from '../../domains/trade/domain/entities/Trade.entity';
import { TradeState }         from '../../domains/trade/domain/enums/TradeState.enum';
import { ITimeoutPolicy, TimeoutCheckResult } from './ITimeoutPolicy';

/**
 * SellerResponseTimeoutPolicy — auto-transitions trades where the seller
 * has not confirmed delivery within the configured window.
 *
 * Applies only to trades in WAITING_SELLER state. The deadline is computed
 * from the trade's `updatedAt` timestamp (which reflects when the trade
 * entered WAITING_SELLER).
 *
 * Default window: 24 hours from entering WAITING_SELLER.
 *
 * When timed out, the trade should be cancelled via Trade.cancel() with
 * a system-generated reason. The job runner handles this — the policy
 * only checks eligibility and deadline.
 */
export class SellerResponseTimeoutPolicy implements ITimeoutPolicy<Trade> {
  readonly policyName = 'seller_response_timeout';

  /** Default: 24 hours. */
  static readonly DEFAULT_WINDOW_MS = 24 * 60 * 60 * 1_000;

  private readonly _windowMs: number;

  constructor(windowMs: number = SellerResponseTimeoutPolicy.DEFAULT_WINDOW_MS) {
    this._windowMs = windowMs;
  }

  get windowMs(): number {
    return this._windowMs;
  }

  computeDeadline(trade: Trade): Date | undefined {
    if (trade.state !== TradeState.WAITING_SELLER) return undefined;
    // updatedAt reflects when the trade entered WAITING_SELLER.
    return new Date(trade.updatedAt.getTime() + this._windowMs);
  }

  check(trade: Trade, asOf: Date = new Date()): TimeoutCheckResult {
    if (trade.isTerminal) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade is in terminal state ${trade.state}` };
    }

    if (trade.state !== TradeState.WAITING_SELLER) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade state ${trade.state} is not WAITING_SELLER` };
    }

    const deadline = this.computeDeadline(trade)!;
    const diff     = asOf.getTime() - deadline.getTime();

    if (diff >= 0) {
      return { status: 'TIMED_OUT', deadlineAt: deadline, elapsedMs: diff };
    }

    return { status: 'NOT_YET', deadlineAt: deadline, remainingMs: Math.abs(diff) };
  }
}
