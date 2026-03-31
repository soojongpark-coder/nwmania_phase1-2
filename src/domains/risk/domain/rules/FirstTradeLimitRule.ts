import { RiskCheckRequest }  from '../service/RiskCheckRequest';
import { IRiskRule }         from './IRiskRule';
import { RiskRuleResult }    from './RiskRuleResult';

/**
 * FirstTradeLimitRule — flags or blocks trades that exceed the maximum amount
 * allowed for a buyer's first trade on the platform.
 *
 * ─── Rationale ────────────────────────────────────────────────────────────────
 *
 *   New accounts carry elevated fraud risk. Restricting the first trade to a
 *   lower monetary ceiling limits potential losses while allowing new users to
 *   establish a transaction history.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   ONLY applies when `request.isFirstTrade === true`. If the flag is absent
 *   or false the rule returns SKIP immediately.
 *
 *   IF isFirstTrade AND amount > hardLimit → BLOCK
 *   IF isFirstTrade AND amount > softLimit → FLAG
 *   IF isFirstTrade AND amount ≤ softLimit → SKIP (within normal bounds)
 *   IF NOT isFirstTrade                    → SKIP (rule does not apply)
 *   IF amount is absent                    → SKIP (no amount to check)
 *
 * ─── No aggregate mutation ────────────────────────────────────────────────────
 *
 *   This rule reads `RiskCheckRequest.isFirstTrade` and `RiskCheckRequest.amount`
 *   only. It does NOT query any repository, increment any counter, or modify any
 *   domain object. The `isFirstTrade` flag is resolved by the application layer
 *   before calling the risk engine.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `softLimitAmount` — amount above which the trade is flagged for review.
 *   `hardLimitAmount` — amount above which the trade is blocked outright.
 *                       Must be ≥ softLimitAmount.
 *
 *   Both limits are in the smallest currency unit (e.g. Korean Won: integers).
 *
 * ─── Placement ────────────────────────────────────────────────────────────────
 *
 *   Register after bypass rules and alongside other blocking/flagging rules.
 *   Order relative to `BlockedUserRule` does not matter — their concerns are
 *   orthogonal.
 */
export class FirstTradeLimitRule implements IRiskRule {
  readonly ruleId      = 'first-trade-limit';
  readonly description =
    'Flags or blocks first-time trades that exceed per-transaction amount limits';

  constructor(
    private readonly _softLimitAmount: number,
    private readonly _hardLimitAmount: number,
  ) {
    if (_hardLimitAmount < _softLimitAmount) {
      throw new Error(
        `FirstTradeLimitRule: hardLimitAmount (${_hardLimitAmount}) must be ≥ softLimitAmount (${_softLimitAmount})`,
      );
    }
  }

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    // Rule only applies to a buyer's first trade.
    if (!request.isFirstTrade) {
      return RiskRuleResult.skip();
    }

    // If no amount is provided, the rule cannot make a determination.
    if (request.amount === undefined) {
      return RiskRuleResult.skip();
    }

    const { amount } = request;

    if (amount > this._hardLimitAmount) {
      return RiskRuleResult.block(
        `First-trade amount ${amount} exceeds hard limit of ${this._hardLimitAmount}`,
      );
    }

    if (amount > this._softLimitAmount) {
      return RiskRuleResult.flag(
        `First-trade amount ${amount} exceeds soft limit of ${this._softLimitAmount}; flagged for review`,
      );
    }

    return RiskRuleResult.skip();
  }
}
