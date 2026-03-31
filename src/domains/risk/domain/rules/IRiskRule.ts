import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { RiskRuleResult }   from './RiskRuleResult';

export { RiskRuleResult };

/**
 * @deprecated Use `RiskRuleResult` instead.
 * This alias remains for backward compatibility and will be removed in Phase 3.
 */
export type RiskRuleOutcome = RiskRuleResult;

/**
 * IRiskRule — contract for a single, focused risk evaluation.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. Single responsibility: each rule checks exactly one thing.
 *      Combining concerns (e.g. blocked users AND blocked categories) is
 *      permitted only when the checks are logically inseparable.
 *
 *   2. Synchronous evaluation: rules work on the data already in
 *      RiskCheckRequest. No I/O allowed inside `evaluate()`.
 *      Phase 2: if async lookups are needed (e.g. velocity from DB), make the
 *      interface async and update the engine accordingly.
 *
 *   3. No side effects: `evaluate()` must be a pure function — same input
 *      always produces the same output. Logging, caching, and persistence
 *      are the engine's responsibility, not the rule's.
 *
 *   4. Stable ruleId: use kebab-case strings. The ruleId is persisted in
 *      RiskDecision log rows so it must not change between deployments unless
 *      you are intentionally deprecating a rule.
 *
 * ─── Adding a new rule ────────────────────────────────────────────────────────
 *
 *   1. Implement this interface in a new file under `domain/rules/`.
 *   2. Choose a stable, unique `ruleId` and an optional human-readable `description`.
 *   3. Use `RiskRuleResult` factory helpers: `RiskRuleResult.allow()`,
 *      `RiskRuleResult.skip()`, `RiskRuleResult.flag(reason)`,
 *      `RiskRuleResult.block(reason)`.
 *   4. Register it in the `RiskRuleEngine` rule list (AppContainer).
 *   5. Order matters: bypass rules go first, blocking rules after.
 *   6. Write a unit test for each distinct branch of `evaluate()`.
 *
 *   No changes to `IRiskCheckService`, `RiskDecision`, or any caller are required.
 */
export interface IRiskRule {
  /**
   * Stable, unique identifier for this rule.
   * Persisted in `RiskDecision.ruleId` — do not rename without a migration.
   */
  readonly ruleId: string;

  /**
   * Optional human-readable description of what this rule checks.
   * Surfaced in operator dashboards and rule registry listings.
   */
  readonly description?: string;

  /**
   * Evaluate the request against this rule's policy.
   *
   * Must be synchronous and side-effect-free. Never throws.
   * Use the `RiskRuleResult` factory helpers to construct the return value.
   */
  evaluate(request: RiskCheckRequest): RiskRuleResult;
}
