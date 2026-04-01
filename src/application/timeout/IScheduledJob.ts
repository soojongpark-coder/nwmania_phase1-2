/**
 * Result of a single scheduled job run.
 */
export interface ScheduledJobRunResult {
  /** Human-readable job name. */
  readonly jobName: string;

  /** Number of entities scanned. */
  readonly scanned: number;

  /** Number of entities that timed out and were transitioned. */
  readonly transitioned: number;

  /** Number of entities that were skipped (not eligible or not yet timed out). */
  readonly skipped: number;

  /** Number of entities that failed to transition (errors). */
  readonly failed: number;

  /** Error details for failed transitions (entity ID → message). */
  readonly errors: readonly { entityId: string; message: string }[];

  /** Duration of the run in milliseconds. */
  readonly durationMs: number;
}

/**
 * IScheduledJob — contract for a background job that runs on a schedule
 * (e.g. every 1 minute) and processes entities that have exceeded a
 * time-based deadline.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Jobs are triggered externally (cron, scheduler, manual invoke).
 *   - Each run scans for eligible entities, checks timeout policies,
 *     and applies transitions through application-layer use cases.
 *   - Jobs are idempotent: running twice is safe (already-transitioned
 *     entities are skipped).
 *   - Jobs do NOT perform direct repository mutations — they go through
 *     use cases or domain methods.
 *
 * ─── Error handling ──────────────────────────────────────────────────────────
 *
 *   A single entity failure does NOT abort the batch. The job continues
 *   processing remaining entities and reports failures in the result.
 */
export interface IScheduledJob {
  /** Human-readable job name for logging. */
  readonly jobName: string;

  /**
   * Execute one run of the job.
   * Returns a summary of what was processed.
   */
  run(): Promise<ScheduledJobRunResult>;
}
