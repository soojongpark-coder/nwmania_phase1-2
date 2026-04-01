import { MigrationTarget }    from './MigrationTarget.enum';
import { MigrationOperation } from './MigrationOperation.enum';
import { MigrationDecision }  from './MigrationDecision';

/**
 * OperationRoutingDecision — enriched routing decision that includes
 * the operation context and a structured explanation for logging.
 *
 * Produced by OperationMigrationRouter for every routing request.
 */
export interface OperationRoutingDecision {
  /** The operation being routed. */
  readonly operation: MigrationOperation;

  /** The migration target chosen. */
  readonly target: MigrationTarget;

  /** Whether the operation should proceed on the new platform. */
  readonly isNewPlatform: boolean;

  /** Whether the operation should proceed on legacy. */
  readonly isLegacy: boolean;

  /** Whether dual-write mode is active. */
  readonly isDualWrite: boolean;

  /** Whether a fallback to legacy was used (no operation-specific engine). */
  readonly isFallback: boolean;

  /** The rule that made the decision (undefined if default/fallback). */
  readonly ruleId?: string;

  /** Structured explanation for logging and admin dashboards. */
  readonly explanation: RoutingExplanation;

  /** The raw engine decision (for advanced consumers). */
  readonly rawDecision: MigrationDecision;
}

/**
 * Structured explanation of why a routing decision was made.
 * Designed for structured logging (JSON-serialisable).
 */
export interface RoutingExplanation {
  /** One-line summary for log lines. */
  readonly summary: string;

  /** Which engine was used (operation-specific or global fallback). */
  readonly engineUsed: string;

  /** Number of rules evaluated before the decision. */
  readonly rulesEvaluated: number;

  /** Whether the decision came from a rule or the default. */
  readonly source: 'RULE' | 'DEFAULT' | 'FALLBACK';

  /** The matching rule's description (if any). */
  readonly ruleDescription?: string;

  /** Context fields that influenced the decision. */
  readonly contextSnapshot: Readonly<Record<string, unknown>>;
}
