import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';
import { RiskCheckRequest } from '../service/RiskCheckRequest';

/**
 * MultiAccountPatternRule — flags or blocks trades where the buyer
 * appears to be operating multiple accounts from the same device or IP.
 *
 * The application layer pre-populates `buyerLinkedAccountCount` on the
 * RiskCheckRequest by querying device fingerprint / IP association data.
 * This rule only evaluates the count — it has no I/O or repository access.
 *
 * ─── Thresholds (configurable) ────────────────────────────────────────────────
 *
 *   softLimit (default 3)  — FLAG when linked accounts >= softLimit
 *   hardLimit (default 5)  — BLOCK when linked accounts >= hardLimit
 *
 * ─── When this rule SKIPs ─────────────────────────────────────────────────────
 *
 *   - buyerLinkedAccountCount is absent (data not available)
 *   - buyerLinkedAccountCount < softLimit (normal behaviour)
 */
export class MultiAccountPatternRule implements IRiskRule {
  readonly ruleId      = 'multi-account-pattern';
  readonly description = 'Flags or blocks buyers operating multiple accounts from the same device/IP';

  private readonly _softLimit: number;
  private readonly _hardLimit: number;

  constructor(softLimit = 3, hardLimit = 5) {
    if (hardLimit < softLimit) {
      throw new Error(
        `MultiAccountPatternRule: hardLimit (${hardLimit}) must be >= softLimit (${softLimit})`,
      );
    }
    this._softLimit = softLimit;
    this._hardLimit = hardLimit;
  }

  get softLimit(): number { return this._softLimit; }
  get hardLimit(): number { return this._hardLimit; }

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    const count = request.buyerLinkedAccountCount;

    // No data available — abstain.
    if (count === undefined || count === null) {
      return RiskRuleResult.skip();
    }

    // Below soft limit — normal.
    if (count < this._softLimit) {
      return RiskRuleResult.skip();
    }

    // At or above hard limit — block.
    if (count >= this._hardLimit) {
      return RiskRuleResult.block(
        `Buyer "${request.buyerId}" is linked to ${count} accounts — ` +
        `exceeds hard limit of ${this._hardLimit}. Possible multi-account abuse.`,
      );
    }

    // Between soft and hard — flag.
    return RiskRuleResult.flag(
      `Buyer "${request.buyerId}" is linked to ${count} accounts — ` +
      `exceeds soft limit of ${this._softLimit}. Monitor for multi-account pattern.`,
    );
  }
}
