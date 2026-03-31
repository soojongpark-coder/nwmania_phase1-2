import { RoutingContext }  from './model/RoutingContext';
import { RoutingDecision } from './model/RoutingDecision';

/**
 * IRoutingPolicyService — contract for deciding which platform handles a request.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   Given a `RoutingContext` that describes the incoming request (game code,
 *   product type, enabled feature flags, environment), return a `RoutingDecision`
 *   that specifies which platform should handle it and why.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   `route()`:
 *   - Is synchronous — routing must never block on I/O in Phase 1.
 *   - Never throws — always returns a valid `RoutingDecision`.
 *   - Always returns a concrete `target` — the implementation must provide a
 *     fallback when no rule matches.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   StaticRoutingPolicyService  — config-driven, pure in-memory rule evaluation.
 *                                 No external dependencies. Phase 1 default.
 *
 *   (Phase 2) DynamicRoutingPolicyService — loads config from a remote store;
 *             refreshes rules without redeployment.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const context: RoutingContext = {
 *   gameCode:      request.gameCode,
 *   productType:   request.productType,
 *   featureFlags:  resolvedFlags,
 *   environment:   process.env.NODE_ENV,
 *   correlationId: req.correlationId,
 * };
 *
 * const { target, reason, ruleId } = routingPolicy.route(context);
 * logger.info({ target, reason, ruleId }, 'Routing decision');
 *
 * if (target === RoutingTarget.NEW_PLATFORM) {
 *   return newPlatformHandler.handle(request);
 * }
 * return legacyClient.forward(request);
 */
export interface IRoutingPolicyService {
  /**
   * Evaluate the routing context and return a platform routing decision.
   *
   * @param context — All available routing signals for this request.
   * @returns         A `RoutingDecision` with a concrete target, reason, and
   *                  optional ruleId. Never undefined.
   */
  route(context: RoutingContext): RoutingDecision;
}
