import { ComparisonDiff } from './ComparisonDiff';

/**
 * ComparisonResultType — the aggregate outcome of a dual-read comparison.
 *
 * ─── Outcome vocabulary ───────────────────────────────────────────────────────
 *
 *   MATCH         — Both platforms returned non-null results and all fields
 *                   are equal. The migration is working correctly for this
 *                   request.
 *
 *   MISMATCH      — Both platforms returned non-null results but at least one
 *                   field differs. `diffs` contains the field-level breakdown.
 *                   Logged at WARN level — requires investigation.
 *
 *   LEGACY_ERROR  — The legacy reader threw an exception or returned an error.
 *                   The new platform result is unaffected; only the comparison
 *                   could not complete. `legacyError` carries the error message.
 *                   Logged at ERROR level.
 *
 *   NEW_ABSENT    — The new platform returned `null` but the legacy platform
 *                   returned a result. The new platform is missing data that
 *                   the legacy platform has. Logged at WARN level.
 *
 *   LEGACY_ABSENT — The legacy platform returned `null` but the new platform
 *                   returned a result. Expected during migration when new data
 *                   is written only to the new platform. Logged at DEBUG level.
 *
 *   BOTH_ABSENT   — Both platforms returned `null`. Agreement on absence.
 *                   Logged at DEBUG level.
 *
 *   SKIPPED       — The comparison was not performed because it is disabled
 *                   (`enabled: false`) or sampled out (`sampleRate` roll).
 *                   No I/O was performed and no log entry is written.
 */
export type ComparisonResultType =
  | 'MATCH'
  | 'MISMATCH'
  | 'LEGACY_ERROR'
  | 'NEW_ABSENT'
  | 'LEGACY_ABSENT'
  | 'BOTH_ABSENT'
  | 'SKIPPED';

/**
 * ComparisonResult — the full output of `DualReadComparisonService.compare()`.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   type         — The aggregate outcome (see ComparisonResultType).
 *
 *   diffs        — Field-level breakdown of differences.
 *                  Empty for MATCH, BOTH_ABSENT, LEGACY_ABSENT, SKIPPED,
 *                  LEGACY_ERROR. Populated for MISMATCH and NEW_ABSENT.
 *
 *   legacyLatencyMs — Wall-clock milliseconds spent waiting for the legacy
 *                     reader to respond. Absent for SKIPPED.
 *
 *   legacyError  — Error message when `type` is LEGACY_ERROR. Absent otherwise.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const result = await comparisonService.compare(query, newPlatformResult);
 *
 * // Fire-and-forget variant (never blocks the primary read path):
 * comparisonService
 *   .compare(query, newPlatformResult)
 *   .catch(err => logger.error('Comparison failed unexpectedly', { err }));
 *
 * // Await variant (useful in test environments):
 * const { type, diffs } = await comparisonService.compare(query, result);
 * expect(type).toBe('MATCH');
 */
export interface ComparisonResult {
  /** Aggregate outcome of the comparison. */
  readonly type: ComparisonResultType;

  /**
   * Field-level differences between legacy and new platform results.
   * Always an array (never undefined); empty when there are no differences
   * or when comparison was not performed.
   */
  readonly diffs: ReadonlyArray<ComparisonDiff>;

  /**
   * Time in milliseconds spent calling the legacy reader.
   * `undefined` when `type` is SKIPPED (no I/O was performed).
   */
  readonly legacyLatencyMs?: number;

  /**
   * Error message captured when the legacy reader threw an exception.
   * Only present when `type` is LEGACY_ERROR.
   */
  readonly legacyError?: string;
}
