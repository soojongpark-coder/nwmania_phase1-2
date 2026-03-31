import { RoutingContext }    from '../model/RoutingContext';
import { IRoutingRule }      from './IRoutingRule';
import { RoutingRuleResult } from './RoutingRuleResult';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * ProductTypeRoutingRule — routes traffic based on the type of product being traded.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   The new platform may initially support only certain product categories
 *   (e.g. in-game items, gold) while account trading or premium currency
 *   remains on the legacy platform. This rule enables product-level routing
 *   without requiring changes to other rules.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF context.productType is absent         → SKIP (no opinion)
 *   IF productType is in _matchProductTypes  → ROUTE_TO(_target, reason)
 *   OTHERWISE                                → SKIP
 *
 * ─── Configuration ────────────────────────────────────────────────────────────
 *
 *   `matchProductTypes` — `ReadonlySet<string>` of product type values to match.
 *                         An empty set is valid; the rule always SKIPs (no-op).
 *
 *   `target`            — The `RoutingTarget` to return when a type matches.
 *                         Defaults to `NEW_PLATFORM`.
 *                         Pass `LEGACY_PLATFORM` to explicitly lock certain
 *                         product types to the legacy platform.
 *
 * ─── Matching ─────────────────────────────────────────────────────────────────
 *
 *   Exact, case-sensitive matching. Normalise product type strings at the API
 *   boundary before building the context.
 *
 * ─── Priority note ────────────────────────────────────────────────────────────
 *
 *   In `StaticRoutingPolicyService`, `ProductTypeRoutingRule` is registered
 *   AFTER `GameCodeRoutingRule`. If a request matches a game code rule, the
 *   product type rule is never evaluated. Configure game code rules for broad
 *   routing; product type rules for cross-game, product-level overrides.
 *
 * @example
 * const rule = new ProductTypeRoutingRule(
 *   new Set(['ITEM', 'GOLD']),
 *   RoutingTarget.NEW_PLATFORM,
 * );
 * rule.evaluate({ productType: 'GOLD' });
 * // → ROUTE_TO NEW_PLATFORM "Product type 'GOLD' matched routing rule → NEW_PLATFORM"
 */
export class ProductTypeRoutingRule implements IRoutingRule {
  readonly ruleId      = 'product-type-routing';
  readonly description: string;

  constructor(
    private readonly _matchProductTypes: ReadonlySet<string>,
    private readonly _target: RoutingTarget = RoutingTarget.NEW_PLATFORM,
  ) {
    this.description = `Routes to ${_target} when product type is in the configured set`;
  }

  evaluate(context: RoutingContext): RoutingRuleResult {
    if (!context.productType) {
      return RoutingRuleResult.skip();
    }

    if (this._matchProductTypes.has(context.productType)) {
      return RoutingRuleResult.routeTo(
        this._target,
        `Product type '${context.productType}' matched routing rule → ${this._target}`,
      );
    }

    return RoutingRuleResult.skip();
  }
}
