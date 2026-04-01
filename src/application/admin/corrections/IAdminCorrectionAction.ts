/**
 * Severity of a correction action — controls approval requirements.
 *
 *   LOW       — informational, auto-approved (memos, notes)
 *   MEDIUM    — operational, may require supervisor sign-off (retries, recomputes)
 *   HIGH      — structural change, requires explicit approval (reconciliation)
 *   CRITICAL  — reserved for future escalation workflows
 */
export type CorrectionSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

/**
 * Status of a correction action execution.
 *
 *   COMPLETED  — action executed successfully
 *   FAILED     — action failed (reason provided)
 *   QUEUED     — action accepted but deferred for async processing
 *   REJECTED   — action rejected by pre-condition check
 */
export type CorrectionStatus = 'COMPLETED' | 'FAILED' | 'QUEUED' | 'REJECTED';

/**
 * AdminCorrectionResult — the outcome of executing a correction action.
 *
 * Immutable, fully auditable. Every correction attempt (success or failure)
 * produces a result that is logged.
 */
export interface AdminCorrectionResult {
  /** Unique ID for this correction attempt (UUID). */
  readonly correctionId: string;

  /** The action type that was executed. */
  readonly actionType: string;

  /** Outcome status. */
  readonly status: CorrectionStatus;

  /** The entity or resource that was targeted. */
  readonly targetId: string;

  /** The type of target (e.g. 'trade', 'wallet', 'payment', 'dispute'). */
  readonly targetType: string;

  /** Admin who initiated the correction. */
  readonly initiatedBy: string;

  /** Human-readable summary of what happened. */
  readonly summary: string;

  /** Detailed reason (especially for FAILED or REJECTED). */
  readonly reason?: string;

  /** Severity of this action. */
  readonly severity: CorrectionSeverity;

  /** ISO 8601 timestamp. */
  readonly executedAt: string;

  /** Correlation ID for cross-system tracing. */
  readonly correlationId: string;
}

/**
 * AdminCorrectionCommand — input for any correction action.
 *
 * All commands share this base shape. Concrete actions may require
 * additional fields passed via the `params` record.
 */
export interface AdminCorrectionCommand {
  /** The correction action to execute (e.g. 'TRIGGER_RECOMPUTE'). */
  readonly actionType: string;

  /** The entity ID to operate on. */
  readonly targetId: string;

  /** The type of target (e.g. 'trade', 'wallet', 'payment'). */
  readonly targetType: string;

  /** Admin user ID initiating the correction. */
  readonly initiatedBy: string;

  /** Free-text reason for the correction (required for audit). */
  readonly reason: string;

  /** Correlation ID from the originating request. */
  readonly correlationId: string;

  /** Action-specific parameters. */
  readonly params?: Readonly<Record<string, unknown>>;
}

/**
 * IAdminCorrectionAction — contract for a single, safe correction operation.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. No direct database writes — all mutations go through domain methods
 *      or application services.
 *   2. Every action has a declared severity so approval workflows can gate
 *      HIGH/CRITICAL actions.
 *   3. Pre-condition validation happens in `canExecute()` before any mutation.
 *   4. Every attempt (success or failure) is fully auditable via the result.
 *   5. Actions are registered by actionType and dispatched by the
 *      AdminCorrectionDispatcher.
 *
 * ─── Adding a new correction action ──────────────────────────────────────────
 *
 *   1. Implement this interface in a new class.
 *   2. Choose a unique, stable actionType (SCREAMING_SNAKE_CASE).
 *   3. Declare the severity level.
 *   4. Implement canExecute() for pre-condition checks.
 *   5. Implement execute() using application services (never raw repos).
 *   6. Register the action in the AdminCorrectionDispatcher.
 */
export interface IAdminCorrectionAction {
  /** Unique action type identifier (e.g. 'TRIGGER_RECOMPUTE'). */
  readonly actionType: string;

  /** Human-readable description for admin dashboards. */
  readonly description: string;

  /** Severity level — controls approval requirements. */
  readonly severity: CorrectionSeverity;

  /** Which target types this action supports (e.g. ['trade', 'wallet']). */
  readonly supportedTargetTypes: readonly string[];

  /**
   * Pre-condition check. Returns true if the action can be safely executed
   * for the given command. Returns false with a reason if not.
   *
   * This is a READ-ONLY check — no mutations.
   */
  canExecute(command: AdminCorrectionCommand): Promise<{
    allowed: boolean;
    reason?: string;
  }>;

  /**
   * Execute the correction action.
   *
   * Must go through domain methods or application services — never
   * write directly to repositories.
   *
   * Returns a fully auditable result.
   */
  execute(command: AdminCorrectionCommand): Promise<AdminCorrectionResult>;
}
