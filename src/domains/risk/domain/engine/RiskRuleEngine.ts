import { IRiskRule }             from '../rules/IRiskRule';
import { RiskCheckRequest }       from '../service/RiskCheckRequest';
import { RiskDecisionType }       from '../enums/RiskDecisionType.enum';
import { RiskFlagEntry, RiskRuleEngineResult } from './RiskRuleEngineResult';

/**
 * RiskRuleEngine — pure, synchronous rule evaluation.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Evaluates an ordered list of `IRiskRule` instances against a single
 *   `RiskCheckRequest` and returns a `RiskRuleEngineResult`. The engine has
 *   no I/O dependencies — it produces a plain result object that the service
 *   layer can persist, log, or transform as needed.
 *
 *   This separation of evaluation from persistence makes the engine:
 *   - Independently testable  (no mock repositories needed)
 *   - Reusable               (embed in any service or use-case without wiring)
 *   - Composable             (wrap inside CompositeRiskRule for nested groups)
 *
 * ─── Engine semantics ─────────────────────────────────────────────────────────
 *
 *   Rules are evaluated in the order supplied to the constructor.
 *
 *   ALLOW  — short-circuit: return ALLOW immediately; no further rules run.
 *            `flags` is empty; `reason` and `ruleId` are absent.
 *
 *   BLOCK  — short-circuit: return BLOCK with `reason` and `ruleId` from the
 *            blocking rule. `flags` contains any FLAGS collected before the BLOCK.
 *
 *   FLAG   — soft signal: append to `flags`; continue evaluating.
 *            If no BLOCK fires, the final decision is FLAG; `reason` and
 *            `ruleId` come from `flags[0]` (first flag raised).
 *
 *   SKIP   — no opinion: continue to the next rule.
 *
 *   If all rules SKIP (or the list is empty): return ALLOW.
 *
 * ─── Precedence ───────────────────────────────────────────────────────────────
 *
 *   BLOCK > FLAG > ALLOW(explicit bypass) > SKIP(implicit allow)
 *
 * ─── Rule ordering guidance ───────────────────────────────────────────────────
 *
 *   1. Bypass rules  (ALLOW outcomes) — first, short-circuit before blockers.
 *   2. Blocking rules (BLOCK outcomes) — after bypass rules.
 *   3. Flagging rules (FLAG outcomes) — last; they are informational.
 *
 * ─── Phase 2: async rules ─────────────────────────────────────────────────────
 *
 *   Change `IRiskRule.evaluate()` to `Promise<RiskRuleResult>`, update the loop
 *   below to `await rule.evaluate(request)`, and add `async` to `run()`.
 *   All synchronous rules remain valid — they resolve trivially.
 */
export class RiskRuleEngine {
  constructor(private readonly _rules: readonly IRiskRule[]) {}

  // ─── Public API ─────────────────────────────────────────────────────────────

  run(request: RiskCheckRequest): RiskRuleEngineResult {
    const flags: RiskFlagEntry[] = [];

    for (const rule of this._rules) {
      const result = rule.evaluate(request);

      switch (result.type) {

        case 'ALLOW':
          // Explicit bypass — short-circuit immediately; discard collected flags.
          return this._allow();

        case 'BLOCK':
          // Hard stop — short-circuit with all flags collected up to this point.
          return this._block(result.reason, rule.ruleId, flags);

        case 'FLAG':
          // Soft signal — record and continue.
          flags.push({ ruleId: rule.ruleId, reason: result.reason });
          break;

        case 'SKIP':
          // No opinion — continue.
          break;
      }
    }

    // All rules evaluated. Return FLAG if any fired; ALLOW otherwise.
    if (flags.length > 0) {
      return this._flagResult(flags);
    }

    return this._allow();
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private _allow(): RiskRuleEngineResult {
    return {
      decision: RiskDecisionType.ALLOW,
      flags:    [],
    };
  }

  private _block(
    reason: string,
    ruleId: string,
    flags:  ReadonlyArray<RiskFlagEntry>,
  ): RiskRuleEngineResult {
    return {
      decision: RiskDecisionType.BLOCK,
      reason,
      ruleId,
      flags,
    };
  }

  private _flagResult(flags: ReadonlyArray<RiskFlagEntry>): RiskRuleEngineResult {
    // The first flag drives the persisted decision metadata (reason + ruleId).
    // All flags are surfaced for analytics via the `flags` array.
    return {
      decision: RiskDecisionType.FLAG,
      reason:   flags[0].reason,
      ruleId:   flags[0].ruleId,
      flags,
    };
  }
}
