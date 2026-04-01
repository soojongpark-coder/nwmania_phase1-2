import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';
import { RiskCheckRequest } from '../service/RiskCheckRequest';

/**
 * RapidRepeatTradeRule — flags or blocks buyers who are initiating
 * trades at an unusually high frequency.
 *
 * The application layer pre-populates `buyerRecentTradeCount` and
 * `recentTradeWindowMinutes` on the RiskCheckRequest by querying
 * the trade repository. This rule only evaluates the counts.
 *
 * ─── Thresholds (configurable) ────────────────────────────────────────────────
 *
 *   softLimit (default 5)  — FLAG when recent trades >= softLimit
 *   hardLimit (default 10) — BLOCK when recent trades >= hardLimit
 *
 * ─── When this rule SKIPs ─────────────────────────────────────────────────────
 *
 *   - buyerRecentTradeCount is absent (data not available)
 *   - buyerRecentTradeCount < softLimit (normal velocity)
 */
export class RapidRepeatTradeRule implements IRiskRule {
  readonly ruleId      = 'rapid-repeat-trade';
  readonly description = 'Flags or blocks buyers with unusually high trade frequency';

  private readonly _softLimit: number;
  private readonly _hardLimit: number;

  constructor(softLimit = 5, hardLimit = 10) {
    if (hardLimit < softLimit) {
      throw new Error(
        `RapidRepeatTradeRule: hardLimit (${hardLimit}) must be >= softLimit (${softLimit})`,
      );
    }
    this._softLimit = softLimit;
    this._hardLimit = hardLimit;
  }

  get softLimit(): number { return this._softLimit; }
  get hardLimit(): number { return this._hardLimit; }

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    const count  = request.buyerRecentTradeCount;
    const window = request.recentTradeWindowMinutes ?? 60;

    if (count === undefined || count === null) {
      return RiskRuleResult.skip();
    }

    if (count < this._softLimit) {
      return RiskRuleResult.skip();
    }

    if (count >= this._hardLimit) {
      return RiskRuleResult.block(
        `Buyer "${request.buyerId}" initiated ${count} trades in the last ${window} minutes — ` +
        `exceeds hard limit of ${this._hardLimit}. Possible automated or abusive behaviour.`,
      );
    }

    return RiskRuleResult.flag(
      `Buyer "${request.buyerId}" initiated ${count} trades in the last ${window} minutes — ` +
      `exceeds soft limit of ${this._softLimit}. Elevated velocity detected.`,
    );
  }
}
