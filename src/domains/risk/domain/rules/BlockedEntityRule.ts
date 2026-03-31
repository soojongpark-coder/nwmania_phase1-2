import { TradeType }      from '../../../trade/domain/enums/TradeType.enum';
import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';

/**
 * BlockedEntityRule — hard-blocks requests involving known bad actors or
 * disallowed trade categories.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Enforces platform-level bans on specific user accounts and trade types.
 *   This is the primary blocking gate: any trade involving a suspended user
 *   or a trade category currently under platform restriction is rejected here.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF buyerId is in blockedUserIds   → BLOCK ('Buyer account is blocked')
 *   IF sellerId is in blockedUserIds  → BLOCK ('Seller account is blocked')
 *   IF tradeType in blockedTradeTypes → BLOCK ('Trade type <X> is not permitted')
 *   ELSE                              → SKIP (no opinion)
 *
 *   Buyer check takes priority over seller check, which takes priority over
 *   trade type check. Only the first matching BLOCK reason is returned.
 *
 *   BLOCK short-circuits the engine — no subsequent rules run.
 *   SKIP lets the engine continue to the next rule.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   blockedUserIds  — `ReadonlySet<string>` of suspended/banned user IDs.
 *   blockedTradeTypes — `ReadonlySet<TradeType>` of disallowed trade categories.
 *
 *   Both sets may be empty (valid no-op — rule always SKIPs).
 *
 *   Phase 2: back these sets with a repository so they can be updated at
 *   runtime without redeploying. Update IRiskRule to async and adjust the engine.
 *
 * ─── Placement ────────────────────────────────────────────────────────────────
 *
 *   Register this rule AFTER bypass rules (e.g. ExceptionUserBypassRule) so
 *   that exception users are never caught by this block.
 */
export class BlockedEntityRule implements IRiskRule {
  readonly ruleId       = 'blocked-entity';
  readonly description  = 'Hard-blocks requests involving banned users or disallowed trade types';

  constructor(
    private readonly _blockedUserIds:    ReadonlySet<string>,
    private readonly _blockedTradeTypes: ReadonlySet<TradeType>,
  ) {}

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    if (this._blockedUserIds.has(request.buyerId)) {
      return RiskRuleResult.block('Buyer account is blocked');
    }

    if (this._blockedUserIds.has(request.sellerId)) {
      return RiskRuleResult.block('Seller account is blocked');
    }

    if (this._blockedTradeTypes.has(request.tradeType)) {
      return RiskRuleResult.block(`Trade type ${request.tradeType} is not permitted`);
    }

    return RiskRuleResult.skip();
  }
}
