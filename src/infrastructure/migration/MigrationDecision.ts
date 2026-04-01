import { MigrationTarget } from './MigrationTarget.enum';

/**
 * MigrationDecision — the output of the migration rule engine.
 */
export interface MigrationDecision {
  /** Where to route this entity/request. */
  readonly target: MigrationTarget;

  /** Explanation of why this target was chosen. */
  readonly reason: string;

  /** The rule that made the decision (undefined if default fallback). */
  readonly ruleId?: string;

  /** True when no rule matched and the default was used. */
  readonly isDefault: boolean;

  /** Total number of rules evaluated. */
  readonly rulesEvaluated: number;
}
