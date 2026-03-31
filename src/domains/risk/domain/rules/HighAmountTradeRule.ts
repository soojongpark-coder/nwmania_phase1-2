import { RiskCheckRequest }  from '../service/RiskCheckRequest';
import { IRiskRule }         from './IRiskRule';
import { RiskRuleResult }    from './RiskRuleResult';

/**
 * HighAmountTradeRule — flags or blocks trades whose value exceeds configured
 * thresholds, regardless of the buyer's trade history.
 *
 * ─── Rationale ────────────────────────────────────────────────────────────────
 *
 *   Unusually large trades attract higher fraud and money-laundering risk.
 *   Platform policy sets a threshold above which every trade is flagged for
 *   manual review. An optional hard limit blocks trades that are so large that
 *   no automated approval is possible.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF amount > hardLimitAmount → BLOCK
 *   IF amount > softLimitAmount → FLAG
 *   IF amount ≤ softLimitAmount → SKIP (within normal bounds)
 *   IF amount is absent         → SKIP (no amount to check)
 *
 *   Unlike `FirstTradeLimitRule`, this rule applies to ALL trades, not just
 *   first trades.
 *
 * ─── No aggregate mutation ────────────────────────────────────────────────────
 *
 *   This rule reads `RiskCheckRequest.amount` only. It does NOT query any
 *   repository, increment any counter, or modify any domain object.
 *   It returns a decision; the engine + service handle persistence.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `softLimitAmount` — amount above which trades are flagged.
 *   `hardLimitAmount` — amount above which trades are blocked.
 *                       Must be ≥ softLimitAmount (enforced in constructor).
 *
 *   Both limits are in the smallest currency unit.
 *
 *   Phase 2: source these thresholds from a configuration repository so they
 *   can be tuned by operators without redeployment.
 *
 * ─── Placement ────────────────────────────────────────────────────────────────
 *
 *   Place after blocking rules (which short-circuit on BLOCK) and before or
 *   alongside other flagging rules. Order relative to other FLAG rules matters
 *   only for the `reason` / `ruleId` surfaced in the decision when multiple
 *   flags fire (the engine uses the first flag).
 */
export class HighAmountTradeRule implements IRiskRule {
  readonly ruleId      = 'high-amount-trade';
  readonly description =
    'Flags or blocks trades whose monetary value exceeds configured risk thresholds';

  constructor(
    private readonly _softLimitAmount: number,
    private readonly _hardLimitAmount: number,
  ) {
    if (_hardLimitAmount < _softLimitAmount) {
      throw new Error(
        `HighAmountTradeRule: hardLimitAmount (${_hardLimitAmount}) must be ≥ softLimitAmount (${_softLimitAmount})`,
      );
    }
  }

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    // If no amount is provided, the rule cannot make a determination.
    if (request.amount === undefined) {
      return RiskRuleResult.skip();
    }

    const { amount } = request;

    if (amount > this._hardLimitAmount) {
      return RiskRuleResult.block(
        `Trade amount ${amount} exceeds hard limit of ${this._hardLimitAmount}`,
      );
    }

    if (amount > this._softLimitAmount) {
      return RiskRuleResult.flag(
        `Trade amount ${amount} exceeds soft limit of ${this._softLimitAmount}; flagged for review`,
      );
    }

    return RiskRuleResult.skip();
  }
}
