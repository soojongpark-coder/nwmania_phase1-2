import { MigrationContext }  from './MigrationContext';
import { MigrationTarget }  from './MigrationTarget.enum';

// ─── Rule result ────────────────────────────────────────────────────────────

export type MigrationRuleResult =
  | { readonly type: 'ROUTE_TO'; readonly target: MigrationTarget; readonly reason: string }
  | { readonly type: 'SKIP' };

// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace MigrationRuleResult {
  export const routeTo = (target: MigrationTarget, reason: string): MigrationRuleResult =>
    ({ type: 'ROUTE_TO', target, reason });

  export const skip = (): MigrationRuleResult =>
    ({ type: 'SKIP' });
}

// ─── Rule interface ─────────────────────────────────────────────────────────

/**
 * IMigrationRule — contract for a single migration routing rule.
 *
 * Rules are pure functions: synchronous, no I/O, no side effects.
 * Each rule checks one dimension of the migration context and returns
 * either a ROUTE_TO decision or SKIP.
 *
 * Rules are evaluated in priority order by the MigrationRuleEngine.
 * First ROUTE_TO wins.
 */
export interface IMigrationRule {
  /** Stable rule identifier (kebab-case). */
  readonly ruleId: string;

  /** Human-readable description. */
  readonly description?: string;

  /** Evaluate the context against this rule's criteria. */
  evaluate(context: MigrationContext): MigrationRuleResult;
}
