import { RoutingTarget } from '../enums/RoutingTarget.enum';

/**
 * RoutingRuleResult — the outcome produced by a single routing rule evaluation.
 *
 * ─── Variants ─────────────────────────────────────────────────────────────────
 *
 *   ROUTE_TO  — The rule has a decisive opinion: route traffic to `target`.
 *               The engine short-circuits and returns this decision immediately
 *               without evaluating lower-priority rules. `reason` is a
 *               human-readable explanation for structured logs.
 *
 *   SKIP      — The rule has no opinion for this context (e.g. the relevant
 *               field is absent from `RoutingContext`, or the value is not in
 *               the configured set). The engine continues to the next rule.
 *
 * ─── Factory methods ──────────────────────────────────────────────────────────
 *
 *   Use the namespace factories rather than constructing literal objects:
 *
 *   RoutingRuleResult.routeTo(RoutingTarget.NEW_PLATFORM, 'game code matched')
 *   RoutingRuleResult.skip()
 *
 * ─── Type guards ──────────────────────────────────────────────────────────────
 *
 *   RoutingRuleResult.isRouteTo(result)  — narrows to ROUTE_TO variant
 *   RoutingRuleResult.isSkip(result)     — narrows to SKIP variant
 */
export type RoutingRuleResult =
  | { readonly type: 'ROUTE_TO'; readonly target: RoutingTarget; readonly reason: string }
  | { readonly type: 'SKIP' };

// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace RoutingRuleResult {
  /**
   * Create a decisive ROUTE_TO result.
   *
   * @param target — Where traffic should be directed.
   * @param reason — Human-readable explanation (included in RoutingDecision.reason).
   */
  export const routeTo = (
    target: RoutingTarget,
    reason: string,
  ): RoutingRuleResult => ({ type: 'ROUTE_TO', target, reason });

  /**
   * Create a SKIP result — the rule has no opinion for this context.
   */
  export const skip = (): RoutingRuleResult => ({ type: 'SKIP' });

  /**
   * Type guard: narrows to the ROUTE_TO variant.
   */
  export const isRouteTo = (
    r: RoutingRuleResult,
  ): r is { type: 'ROUTE_TO'; target: RoutingTarget; reason: string } =>
    r.type === 'ROUTE_TO';

  /**
   * Type guard: narrows to the SKIP variant.
   */
  export const isSkip = (r: RoutingRuleResult): r is { type: 'SKIP' } =>
    r.type === 'SKIP';
}
