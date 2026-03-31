import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';

/**
 * ExceptionUserBypassRule — fast-pass for explicitly trusted users.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Certain platform participants (e.g. internal QA accounts, trusted power
 *   sellers, whitelisted partner accounts) are pre-approved and must never be
 *   blocked or delayed by subsequent risk rules. This rule runs first in the
 *   engine and short-circuits evaluation with ALLOW when either party is in the
 *   exception set.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF buyerId OR sellerId is in the exceptionUserIds set → ALLOW (bypass)
 *   ELSE                                                  → SKIP (no opinion)
 *
 *   ALLOW short-circuits the engine — no subsequent rules run.
 *   SKIP lets the engine continue to the next rule.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   Pass a `ReadonlySet<string>` of user IDs that should always bypass risk
 *   checks. An empty set is valid and makes this rule a no-op (always SKIP).
 *
 *   Phase 2: replace the in-memory set with a repository lookup if the list
 *   must be managed at runtime. Update IRiskRule to async and adjust the engine.
 *
 * ─── Placement ────────────────────────────────────────────────────────────────
 *
 *   Register this rule FIRST in the RuleEngineRiskCheckService rule list.
 *   Bypass rules must precede blocking rules to short-circuit correctly.
 */
export class ExceptionUserBypassRule implements IRiskRule {
  readonly ruleId      = 'exception-user-bypass';
  readonly description = 'Fast-pass for explicitly trusted users (QA accounts, VIP partners)';

  constructor(private readonly _exceptionUserIds: ReadonlySet<string>) {}

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    if (
      this._exceptionUserIds.has(request.buyerId) ||
      this._exceptionUserIds.has(request.sellerId)
    ) {
      return RiskRuleResult.allow();
    }

    return RiskRuleResult.skip();
  }
}
