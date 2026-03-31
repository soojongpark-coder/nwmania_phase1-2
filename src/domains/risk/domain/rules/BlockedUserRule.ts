import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { IRiskRule }        from './IRiskRule';
import { RiskRuleResult }   from './RiskRuleResult';

/**
 * BlockedUserRule — hard-blocks any trade involving a banned user account.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Enforces platform-level bans at the individual user level. Any trade where
 *   either the buyer OR the seller is present in the blocked set is rejected
 *   before any further risk rules run.
 *
 *   This rule is intentionally focused on user identity only. Trade-type
 *   restrictions belong in a separate rule (e.g. `BlockedEntityRule`).
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF buyerId is in blockedUserIds  → BLOCK ('Buyer [<id>] is blocked from trading')
 *   IF sellerId is in blockedUserIds → BLOCK ('Seller [<id>] is blocked from trading')
 *   ELSE                             → SKIP (no opinion)
 *
 *   Buyer check takes priority. Only the first match is returned.
 *
 * ─── Separation from BlockedEntityRule ───────────────────────────────────────
 *
 *   `BlockedEntityRule` combines user blocking AND trade-type blocking. This
 *   rule separates the concerns: use `BlockedUserRule` when you want a dedicated,
 *   user-only gate with its own ruleId in the decision log, and compose it with
 *   a trade-type rule independently.
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `blockedUserIds` — `ReadonlySet<string>` of banned platform user IDs.
 *   An empty set is valid — the rule always SKIPs, acting as a no-op.
 *
 *   Phase 2: replace with a repository-backed lookup so the list can be
 *   updated at runtime without redeployment.
 *
 * ─── Placement ────────────────────────────────────────────────────────────────
 *
 *   Register AFTER bypass rules (e.g. ExceptionUserBypassRule) and BEFORE
 *   any flagging rules.
 */
export class BlockedUserRule implements IRiskRule {
  readonly ruleId      = 'blocked-user';
  readonly description = 'Hard-blocks trades involving banned user accounts';

  constructor(private readonly _blockedUserIds: ReadonlySet<string>) {}

  evaluate(request: RiskCheckRequest): RiskRuleResult {
    if (this._blockedUserIds.has(request.buyerId)) {
      return RiskRuleResult.block(
        `Buyer [${request.buyerId}] is blocked from trading`,
      );
    }

    if (this._blockedUserIds.has(request.sellerId)) {
      return RiskRuleResult.block(
        `Seller [${request.sellerId}] is blocked from trading`,
      );
    }

    return RiskRuleResult.skip();
  }
}
