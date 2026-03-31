/**
 * RiskRuleResult — the typed outcome returned by a single `IRiskRule.evaluate()` call.
 *
 * ─── Outcome semantics ────────────────────────────────────────────────────────
 *
 *   ALLOW  — bypass: this rule explicitly trusts the request. The engine
 *            short-circuits immediately and returns ALLOW without evaluating
 *            any subsequent rules. Reserved for bypass / exception rules.
 *
 *   SKIP   — abstain: this rule has no opinion on this request.
 *            The engine moves on to the next rule. If all rules SKIP, the
 *            engine's final decision is ALLOW (clean request, no rule fired).
 *
 *   FLAG   — soft signal: the request looks suspicious but should not be
 *            blocked. The engine records the flag and continues evaluating.
 *            A later BLOCK can upgrade the outcome. If no BLOCK fires, the
 *            final decision is FLAG.
 *
 *   BLOCK  — hard stop: the request violates policy. The engine short-circuits
 *            immediately and returns BLOCK. No subsequent rules are evaluated.
 *
 * ─── Engine precedence ────────────────────────────────────────────────────────
 *
 *   BLOCK > FLAG > ALLOW(bypass) > SKIP
 *
 *   In practice:
 *     - ALLOW and BLOCK always short-circuit (no further rules run).
 *     - FLAG is recorded; evaluation continues so a BLOCK can override it.
 *     - SKIP is ignored; evaluation continues.
 *
 * ─── Factory namespace ────────────────────────────────────────────────────────
 *
 *   Use the co-located `RiskRuleResult` namespace to construct outcomes without
 *   repeating inline object literals:
 *
 *     return RiskRuleResult.skip();
 *     return RiskRuleResult.block('Buyer account is blocked');
 *     return RiskRuleResult.flag('Unusual velocity detected');
 *     return RiskRuleResult.allow();
 *
 * ─── Adding a new outcome type ────────────────────────────────────────────────
 *
 *   Extend this union and update `RiskRuleEngine.run()` to handle the new type.
 *   Existing rules that never produce the new type need no changes.
 */
export type RiskRuleResult =
  | { readonly type: 'ALLOW' }
  | { readonly type: 'SKIP'  }
  | { readonly type: 'FLAG';  readonly reason: string }
  | { readonly type: 'BLOCK'; readonly reason: string };

// ─── Factory + type-guard namespace ──────────────────────────────────────────

/**
 * Namespace merged with the `RiskRuleResult` type.
 *
 * Provides factory helpers and type guards. Importing `RiskRuleResult` gives
 * access to both the type and the helpers in one import.
 */
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace RiskRuleResult {
  // ─── Factories ──────────────────────────────────────────────────────────────

  /** Bypass: short-circuit with an ALLOW outcome. */
  export const allow = (): RiskRuleResult => ({ type: 'ALLOW' });

  /** Abstain: this rule has no opinion; continue to the next rule. */
  export const skip  = (): RiskRuleResult => ({ type: 'SKIP' });

  /**
   * Soft flag: the request is suspicious but not blocked.
   * Evaluation continues; a BLOCK from a later rule will override this.
   */
  export const flag  = (reason: string): RiskRuleResult => ({ type: 'FLAG',  reason });

  /**
   * Hard stop: the request violates policy.
   * Short-circuits the engine — no further rules run.
   */
  export const block = (reason: string): RiskRuleResult => ({ type: 'BLOCK', reason });

  // ─── Type guards ────────────────────────────────────────────────────────────

  export const isAllow = (r: RiskRuleResult): r is { type: 'ALLOW' } =>
    r.type === 'ALLOW';

  export const isSkip  = (r: RiskRuleResult): r is { type: 'SKIP' } =>
    r.type === 'SKIP';

  export const isFlag  = (
    r: RiskRuleResult,
  ): r is { type: 'FLAG'; reason: string } => r.type === 'FLAG';

  export const isBlock = (
    r: RiskRuleResult,
  ): r is { type: 'BLOCK'; reason: string } => r.type === 'BLOCK';
}
