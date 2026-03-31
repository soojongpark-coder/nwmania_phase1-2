import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { TradeState } from '../enums/TradeState.enum';

/**
 * Raised when a Trade aggregate method is called that would move the trade
 * into a state that is not reachable from the current state.
 *
 * This is the primary guard for the Trade state machine. Every transition
 * method on the Trade aggregate calls `assertCanTransition()` which throws
 * this exception when the guard fails.
 *
 * ─── HTTP mapping ─────────────────────────────────────────────────────────────
 *
 *   HTTP 422 Unprocessable Entity (inherited from DomainException).
 *   The message is safe to surface directly to the API caller.
 *
 * ─── Logging ──────────────────────────────────────────────────────────────────
 *
 *   Logged at WARN by ErrorLogger — this is an expected business condition,
 *   not a system fault.
 *
 * @example
 * // Thrown automatically by Trade.confirmDelivery() when state is not IN_ESCROW:
 * const trade = Trade.create({ ... });   // state = PENDING
 * trade.confirmDelivery();               // throws InvalidTradeTransitionException
 *
 * // Catch in an application service and surface as Result.fail:
 * try {
 *   trade.confirmDelivery();
 * } catch (err) {
 *   if (err instanceof InvalidTradeTransitionException) {
 *     return Result.fail(err);
 *   }
 *   throw err; // re-throw unexpected errors
 * }
 *
 * // Or let it bubble to the global error handler for HTTP 422.
 */
export class InvalidTradeTransitionException extends DomainException {
  readonly code = 'INVALID_TRADE_TRANSITION';

  /** The state the trade was in when the illegal transition was attempted. */
  readonly fromState: TradeState;

  /** The state that was illegally requested. */
  readonly toState: TradeState;

  /** The trade's identity — useful for correlating with logs. */
  readonly tradeId: string;

  constructor(tradeId: string, from: TradeState, to: TradeState) {
    super(
      `Trade "${tradeId}": transition from "${from}" to "${to}" is not permitted.`,
    );
    this.tradeId = tradeId;
    this.fromState = from;
    this.toState = to;
  }
}
