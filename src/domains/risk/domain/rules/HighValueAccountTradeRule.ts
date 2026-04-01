import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';
import { RiskCheckRequest } from '../service/RiskCheckRequest';

/**
 * HighValueAccountTradeRule — flags or blocks high-value trades for
 * GAME_ACCOUNT product type.
 *
 * Account trades are inherently higher risk than item trades because
 * they involve full account ownership transfer. This rule applies
 * stricter amount thresholds specifically for GAME_ACCOUNT products.
 *
 * ─── Applicability ────────────────────────────────────────────────────────────
 *
 *   Only evaluates when `productType === 'GAME_ACCOUNT'` and `amount` is
 *   present. SKIPs for all other product types.
 *
 * ─── Thresholds (configurable) ────────────────────────────────────────────────
 *
 *   softLimit (default ₩500,000)  — FLAG for high-value account trades
 *   hardLimit (default ₩5,000,000) — BLOCK for extremely high-value account trades
 *
 *   These are intentionally lower than the general HighAmountTradeRule
 *   thresholds because account trades carry more inherent risk.
 */
export class HighValueAccountTradeRule implements IRiskRule {
  readonly ruleId      = 'high-value-account-trade';
  readonly description = 'Flags or blocks high-value GAME_ACCOUNT trades with stricter thresholds';

  private readonly _softLimit: number;
  private readonly _hardLimit: number;

  constructor(softLimit = 500_000, hardLimit = 5_000_000) {
    if (hardLimit < softLimit) {
      throw new Error(
        `HighValueAccountTradeRule: hardLimit (${hardLimit}) must be >= softLimit (${softLimit})`,
      );
    }
    this._softLimit = softLimit;
    this._hardLimit = hardLimit;
  }

  get softLimit(): number { return this._softLimit; }
  get hardLimit(): number { return this._hardLimit; }

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    // Only applies to GAME_ACCOUNT product type.
    if (request.productType !== 'GAME_ACCOUNT') {
      return RiskRuleResult.skip();
    }

    // No amount — can't evaluate.
    if (request.amount === undefined || request.amount === null) {
      return RiskRuleResult.skip();
    }

    const amount = request.amount;

    // Below soft limit — normal account trade.
    if (amount <= this._softLimit) {
      return RiskRuleResult.skip();
    }

    // Above hard limit — block.
    if (amount > this._hardLimit) {
      return RiskRuleResult.block(
        `GAME_ACCOUNT trade amount ${amount} exceeds hard limit ${this._hardLimit}. ` +
        `High-value account trades require manual verification.`,
      );
    }

    // Between soft and hard — flag.
    return RiskRuleResult.flag(
      `GAME_ACCOUNT trade amount ${amount} exceeds soft limit ${this._softLimit}. ` +
      `Elevated risk for high-value account trade.`,
    );
  }
}
