import { RoutingContext }    from '../model/RoutingContext';
import { RoutingRuleResult } from './RoutingRuleResult';

/**
 * IRoutingRule — contract for a single routing rule.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   Each rule encapsulates exactly ONE routing signal (game code, product type,
 *   feature flag, environment). Rules are composed by `RoutingPolicyEngine`,
 *   which evaluates them in priority order and returns the first decisive result.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   `evaluate()` MUST:
 *     - Be pure: no side effects, no I/O, no thrown exceptions.
 *     - Return ROUTE_TO only when the rule has a confident, complete opinion.
 *     - Return SKIP when the relevant context field is absent or the value is
 *       not in the configured set.
 *     - Never mutate the context object.
 *
 * ─── Independence ─────────────────────────────────────────────────────────────
 *
 *   Each rule is independently testable with no mock dependencies — just
 *   construct the rule and call `evaluate()` with a plain `RoutingContext`.
 *   `RoutingPolicyEngine.spec.ts` tests rule composition; individual rule
 *   spec files test the rule's own logic in isolation.
 *
 * ─── Phase 2: async rules ─────────────────────────────────────────────────────
 *
 *   If a rule needs I/O (e.g. remote feature flag service, per-user allowlist
 *   DB lookup), change the return type to `Promise<RoutingRuleResult>` and
 *   update the engine loop with `await`. All existing synchronous rules stay
 *   valid — they resolve trivially.
 */
export interface IRoutingRule {
  /**
   * Stable identifier included in `RoutingDecision.ruleId` and structured logs.
   *
   * Must be unique across all rules registered in the engine. Changing this
   * value is a breaking change for any downstream log consumer or alert.
   */
  readonly ruleId: string;

  /**
   * Optional human-readable description for documentation and debugging tools.
   */
  readonly description?: string;

  /**
   * Evaluate the routing context and return a decisive opinion or SKIP.
   *
   * @param context — All available routing signals for this request.
   * @returns         ROUTE_TO(target, reason) if the rule fires; SKIP otherwise.
   */
  evaluate(context: RoutingContext): RoutingRuleResult;
}
