import { Trade }              from '../../domains/trade/domain/entities/Trade.entity';
import { TradeState }         from '../../domains/trade/domain/enums/TradeState.enum';
import { ITimeoutPolicy, TimeoutCheckResult } from './ITimeoutPolicy';

/**
 * States eligible for inactivity timeout.
 * IN_ESCROW and DISPUTED trades can become stale if no action is taken.
 */
const ELIGIBLE_STATES: ReadonlySet<TradeState> = new Set([
  TradeState.IN_ESCROW,
  TradeState.DISPUTED,
]);

/**
 * TradeInactivityTimeoutPolicy — auto-cancels trades that have been
 * idle (no state transitions) beyond the configured window.
 *
 * Applies to IN_ESCROW and DISPUTED trades. The deadline is computed
 * from the trade's `updatedAt` timestamp (the last state transition).
 *
 * Default window: 7 days from last activity.
 *
 * When timed out, the trade should be cancelled via Trade.cancel()
 * with a system-generated reason. Disputed trades should also have
 * their dispute resolved (handled by the job runner, not this policy).
 */
export class TradeInactivityTimeoutPolicy implements ITimeoutPolicy<Trade> {
  readonly policyName = 'trade_inactivity_timeout';

  /** Default: 7 days. */
  static readonly DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1_000;

  private readonly _windowMs: number;

  constructor(windowMs: number = TradeInactivityTimeoutPolicy.DEFAULT_WINDOW_MS) {
    this._windowMs = windowMs;
  }

  get windowMs(): number {
    return this._windowMs;
  }

  computeDeadline(trade: Trade): Date | undefined {
    if (!ELIGIBLE_STATES.has(trade.state)) return undefined;
    return new Date(trade.updatedAt.getTime() + this._windowMs);
  }

  check(trade: Trade, asOf: Date = new Date()): TimeoutCheckResult {
    if (trade.isTerminal) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade is in terminal state ${trade.state}` };
    }

    if (!ELIGIBLE_STATES.has(trade.state)) {
      return { status: 'NOT_ELIGIBLE', reason: `Trade state ${trade.state} is not eligible for inactivity timeout` };
    }

    const deadline = this.computeDeadline(trade)!;
    const diff     = asOf.getTime() - deadline.getTime();

    if (diff >= 0) {
      return { status: 'TIMED_OUT', deadlineAt: deadline, elapsedMs: diff };
    }

    return { status: 'NOT_YET', deadlineAt: deadline, remainingMs: Math.abs(diff) };
  }
}
