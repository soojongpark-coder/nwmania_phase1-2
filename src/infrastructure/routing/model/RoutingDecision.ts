import { RoutingTarget } from '../enums/RoutingTarget.enum';

/**
 * RoutingDecision — the output produced by the routing policy engine.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   target    — Where the request should be handled. Always present.
 *
 *   reason    — Human-readable explanation for the decision. Always present —
 *               the engine generates a fallback reason even when no rule fired.
 *               Use this in structured logs for routing observability.
 *
 *   ruleId    — The stable `ruleId` of the rule that produced this decision.
 *               `undefined` when the engine fell back to the default target
 *               (i.e. no rule matched).
 *
 *   isDefault — `true` when no explicit rule matched and the engine used the
 *               configured default target. `false` when a rule fired.
 *               Prefer this boolean over checking `ruleId === undefined`.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const decision = service.route(context);
 *
 * logger.info({ ...decision, correlationId }, 'Routing decision');
 *
 * if (decision.target === RoutingTarget.NEW_PLATFORM) {
 *   return handleOnNewPlatform(request);
 * }
 * return delegateToLegacy(request);
 */
export interface RoutingDecision {
  /**
   * Where the request should be handled.
   *
   * Always one of `RoutingTarget.NEW_PLATFORM` or `RoutingTarget.LEGACY_PLATFORM`.
   * Never undefined — the engine always produces a concrete target.
   */
  readonly target: RoutingTarget;

  /**
   * Human-readable explanation of why this target was chosen.
   *
   * Suitable for structured logging. Contains enough detail to identify
   * which signal drove the decision (e.g. game code, feature flag name,
   * environment). Never empty.
   */
  readonly reason: string;

  /**
   * The `ruleId` of the rule that produced this decision.
   *
   * `undefined` when `isDefault` is `true` (no rule matched; the engine used
   * the configured default target).
   */
  readonly ruleId?: string;

  /**
   * `true` if no routing rule matched and the engine fell back to the
   * configured default target. `false` if a rule explicitly chose the target.
   */
  readonly isDefault: boolean;
}
