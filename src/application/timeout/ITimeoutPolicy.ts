/**
 * TimeoutCheckResult — outcome of checking whether an entity has timed out.
 *
 *   TIMED_OUT     — deadline elapsed; entity should be auto-transitioned
 *   NOT_YET       — deadline not reached; no action needed
 *   NOT_ELIGIBLE  — entity is in a state that does not support this timeout
 */
export type TimeoutCheckResult =
  | { readonly status: 'TIMED_OUT';    readonly deadlineAt: Date; readonly elapsedMs: number }
  | { readonly status: 'NOT_YET';     readonly deadlineAt: Date; readonly remainingMs: number }
  | { readonly status: 'NOT_ELIGIBLE'; readonly reason: string };

/**
 * ITimeoutPolicy — generic contract for evaluating whether an entity
 * has exceeded a time-based deadline and should be auto-transitioned.
 *
 * Policies are stateless and perform no I/O — they operate on the entity
 * passed to them and return a pure result.
 *
 * ─── Responsibility ───────────────────────────────────────────────────────────
 *
 *   - Determine eligibility: is the entity in a state that can time out?
 *   - Compute the deadline from entity properties (creation time, last update, etc.)
 *   - Check whether the deadline has passed relative to a reference time
 *
 * ─── What policies do NOT do ──────────────────────────────────────────────────
 *
 *   - Mutate the entity
 *   - Perform repository calls
 *   - Dispatch events
 *
 * The use case / job runner calls the policy, then acts on the result.
 *
 * @typeParam TEntity The aggregate or entity type this policy evaluates.
 */
export interface ITimeoutPolicy<TEntity> {
  /** Human-readable name for logging and monitoring. */
  readonly policyName: string;

  /**
   * Compute the timeout deadline for an entity.
   * Returns undefined if the entity has no deadline (e.g. no expiresAt set).
   */
  computeDeadline(entity: TEntity): Date | undefined;

  /**
   * Full check: is the entity eligible AND has the deadline passed?
   *
   * @param entity  The aggregate to evaluate.
   * @param asOf    The reference time (defaults to now). Pass a specific
   *                time for deterministic testing.
   */
  check(entity: TEntity, asOf?: Date): TimeoutCheckResult;
}
