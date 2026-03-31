import { RoutingContext }    from '../model/RoutingContext';
import { IRoutingRule }      from './IRoutingRule';
import { RoutingRuleResult } from './RoutingRuleResult';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * GameCodeRoutingRule — routes traffic based on the game identifier.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Different games may have been migrated to the new platform at different
 *   times. This rule allows per-game routing by maintaining a configurable set
 *   of game codes that map to a specific target platform.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF context.gameCode is absent          → SKIP (no opinion)
 *   IF gameCode is in _matchGameCodes      → ROUTE_TO(_target, reason)
 *   OTHERWISE                              → SKIP
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `matchGameCodes` — `ReadonlySet<string>` of game code values to match.
 *                      An empty set is valid; the rule always SKIPs (no-op).
 *
 *   `target`         — The `RoutingTarget` to return when a code matches.
 *                      Defaults to `NEW_PLATFORM` — the common migration case.
 *                      Pass `LEGACY_PLATFORM` to explicitly pin certain games
 *                      to the legacy platform even when a higher-priority rule
 *                      would otherwise allow them to reach the new platform.
 *
 * ─── Matching ─────────────────────────────────────────────────────────────────
 *
 *   Matching is exact and case-sensitive. Normalise game codes at the API
 *   boundary (e.g. toUpperCase()) before building the context.
 *
 * ─── Phase 2 ──────────────────────────────────────────────────────────────────
 *
 *   Replace the in-memory Set with a repository-backed lookup if the game-code
 *   list must be managed at runtime without redeployment.
 *
 * @example
 * const rule = new GameCodeRoutingRule(
 *   new Set(['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W']),
 *   RoutingTarget.NEW_PLATFORM,
 * );
 * rule.evaluate({ gameCode: 'MAPLE_STORY' });
 * // → ROUTE_TO NEW_PLATFORM "Game code 'MAPLE_STORY' matched routing rule → NEW_PLATFORM"
 */
export class GameCodeRoutingRule implements IRoutingRule {
  readonly ruleId      = 'game-code-routing';
  readonly description: string;

  constructor(
    private readonly _matchGameCodes: ReadonlySet<string>,
    private readonly _target: RoutingTarget = RoutingTarget.NEW_PLATFORM,
  ) {
    this.description = `Routes to ${_target} when game code is in the configured set`;
  }

  evaluate(context: RoutingContext): RoutingRuleResult {
    if (!context.gameCode) {
      return RoutingRuleResult.skip();
    }

    if (this._matchGameCodes.has(context.gameCode)) {
      return RoutingRuleResult.routeTo(
        this._target,
        `Game code '${context.gameCode}' matched routing rule → ${this._target}`,
      );
    }

    return RoutingRuleResult.skip();
  }
}
