import { RoutingContext }    from '../model/RoutingContext';
import { IRoutingRule }      from './IRoutingRule';
import { RoutingRuleResult } from './RoutingRuleResult';
import { RoutingTarget }     from '../enums/RoutingTarget.enum';

/**
 * RollbackSwitchRule — safe-fail gate that forces legacy unless a named flag is
 * explicitly enabled.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During a platform migration, each forward step (routing traffic to the new
 *   platform) should have a corresponding rollback switch. This rule models the
 *   inverse of `FeatureFlagRoutingRule`:
 *
 *   ┌─────────────────────────────────────────────────────────────────────────┐
 *   │  FeatureFlagRoutingRule  — flag PRESENT → route to target               │
 *   │                           flag absent  → SKIP                           │
 *   │                                                                         │
 *   │  RollbackSwitchRule      — flag PRESENT → SKIP (allow routing to        │
 *   │                                            proceed normally)            │
 *   │                           flag ABSENT  → ROUTE_TO LEGACY_PLATFORM       │
 *   └─────────────────────────────────────────────────────────────────────────┘
 *
 *   The consequence is a safe-fail default: if the flag service is unreachable,
 *   if the flag was never set, or if an operator clears the flag in response to
 *   an incident, the rule fires and all matched traffic returns to the legacy
 *   platform automatically — no code change, no redeployment.
 *
 * ─── Decision logic ───────────────────────────────────────────────────────────
 *
 *   IF context.featureFlags is absent (undefined)             → ROUTE_TO LEGACY
 *   IF context.featureFlags does NOT contain flagName         → ROUTE_TO LEGACY
 *   IF context.featureFlags contains flagName                 → SKIP
 *
 *   When `context.featureFlags` is undefined it means the caller could not
 *   (or chose not to) resolve flags before building the context. This is treated
 *   as "flag disabled" — the safe-fail path. If you want a rollback switch to
 *   stay dormant when flags are unresolved, pass an empty Set instead of omitting
 *   the field; but be aware that an empty Set also means no flags are enabled,
 *   which will also fire this rule.
 *
 * ─── Contrast with FeatureFlagRoutingRule(flag, LEGACY_PLATFORM) ──────────────
 *
 *   A `FeatureFlagRoutingRule` targeting LEGACY_PLATFORM is an explicit
 *   opt-in killswitch (operator must toggle the flag ON to activate rollback).
 *
 *   A `RollbackSwitchRule` is an implicit safe-fail gate (operator must keep
 *   the flag ON to allow new-platform routing; clearing the flag activates
 *   rollback passively).
 *
 *   Use `RollbackSwitchRule` when the new platform should receive traffic ONLY
 *   after explicit sign-off. Use `FeatureFlagRoutingRule(flag, LEGACY)` when
 *   you want to trigger a rollback by flipping a flag from off to on.
 *
 * ─── ruleId ───────────────────────────────────────────────────────────────────
 *
 *   Format: `rollback-switch:<flagName>`
 *
 *   The flag name is embedded so that `RoutingDecision.ruleId` in structured
 *   logs identifies exactly which switch triggered the rollback.
 *
 * ─── No shared mutable state ──────────────────────────────────────────────────
 *
 *   The rule is constructed with an immutable flag name and reads only from the
 *   `RoutingContext` passed at evaluation time. There is no singleton, no
 *   module-level variable, and no service injection. The same instance is safe
 *   to share across concurrent requests.
 *
 * @example
 * // In StaticRoutingPolicyService config — register BEFORE all other rules:
 * rollbackSwitches: ['NEW_PLATFORM_ACTIVE', 'MAPLE_STORY_MIGRATION_CLEARED']
 *
 * // Direct instantiation:
 * const rule = new RollbackSwitchRule('NEW_PLATFORM_ACTIVE');
 *
 * rule.evaluate({ featureFlags: new Set(['NEW_PLATFORM_ACTIVE']) });
 * // → SKIP — flag is present, routing proceeds normally
 *
 * rule.evaluate({ featureFlags: new Set() });
 * // → ROUTE_TO LEGACY_PLATFORM — flag absent, rollback fires
 *
 * rule.evaluate({});
 * // → ROUTE_TO LEGACY_PLATFORM — flags unresolved, safe-fail fires
 */
export class RollbackSwitchRule implements IRoutingRule {
  readonly ruleId:      string;
  readonly description: string;

  constructor(
    private readonly _flagName: string,
  ) {
    this.ruleId      = `rollback-switch:${_flagName}`;
    this.description =
      `Forces LEGACY_PLATFORM unless feature flag '${_flagName}' is explicitly enabled`;
  }

  evaluate(context: RoutingContext): RoutingRuleResult {
    // Flag present and enabled → switch is cleared, this rule has no opinion.
    if (context.featureFlags?.has(this._flagName)) {
      return RoutingRuleResult.skip();
    }

    // Flag absent or featureFlags unresolved → safe-fail, force legacy.
    const reason = context.featureFlags === undefined
      ? `Rollback switch '${this._flagName}' fired: feature flags were not resolved ` +
        `(safe-fail) → ${RoutingTarget.LEGACY_PLATFORM}`
      : `Rollback switch '${this._flagName}' fired: flag is not enabled ` +
        `→ ${RoutingTarget.LEGACY_PLATFORM}`;

    return RoutingRuleResult.routeTo(RoutingTarget.LEGACY_PLATFORM, reason);
  }
}
