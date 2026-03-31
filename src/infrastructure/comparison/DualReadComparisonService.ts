import { ILogger }          from '../logging/Logger';
import { ILegacyReader }    from './ILegacyReader';
import { DualReadOptions }  from './DualReadOptions';
import { DualReadComparator } from './DualReadComparator';
import { ComparisonResult } from './model/ComparisonResult';

/**
 * DualReadComparisonService — shadow-read orchestrator.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During a platform migration, this service runs a "shadow read" against the
 *   legacy platform for every (sampled) call made to the new platform. It
 *   compares the two results field-by-field and logs any discrepancies.
 *
 *   The PRIMARY read path is never blocked or affected — callers fire-and-forget
 *   or await for test assertions, but the new-platform result is always returned
 *   to the caller regardless of what happens on the legacy side.
 *
 * ─── Outcome vocabulary ───────────────────────────────────────────────────────
 *
 *   SKIPPED       — Comparison disabled or sampled out. No legacy I/O.
 *   MATCH         — Both sides returned equal non-null results.
 *   MISMATCH      — Both sides returned results that differ.  → WARN log.
 *   LEGACY_ERROR  — Legacy reader threw.                      → ERROR log.
 *   NEW_ABSENT    — New platform returned null; legacy didn't. → WARN log.
 *   LEGACY_ABSENT — Legacy returned null; new platform didn't. → DEBUG log.
 *   BOTH_ABSENT   — Both returned null.                        → DEBUG log.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * // Wire in the DI container (Phase 1 — placeholder):
 * const comparisonService = new DualReadComparisonService(
 *   new NoOpLegacyReader(),
 *   logger,
 *   { enabled: false, label: 'trade-read' },
 * );
 *
 * // In a read handler — fire-and-forget:
 * const newResult = await newPlatformRepo.findById(id);
 * comparisonService
 *   .compare({ id }, newResult)
 *   .catch(err => logger.error('Comparison failed unexpectedly', { err }));
 * return newResult;
 *
 * // In a read handler — await (e.g. in integration tests):
 * const { type, diffs } = await comparisonService.compare({ id }, newResult);
 */
export class DualReadComparisonService<TQuery, TResult> {
  private readonly _enabled:    boolean;
  private readonly _sampleRate: number;
  private readonly _label:      string;

  constructor(
    private readonly _legacyReader: ILegacyReader<TQuery, TResult>,
    private readonly _logger: ILogger,
    private readonly _options: DualReadOptions<TResult> = {},
  ) {
    this._enabled    = _options.enabled    ?? true;
    this._sampleRate = Math.min(1, Math.max(0, _options.sampleRate ?? 1));
    this._label      = _options.label      ?? 'dual-read';
  }

  /**
   * Run the shadow read and comparison for the given query and new-platform result.
   *
   * @param query     — The same query that was used for the new platform read.
   * @param newResult — The result returned by the new platform (may be null).
   * @param correlationId — Optional trace ID to include in log entries.
   */
  async compare(
    query:         TQuery,
    newResult:     TResult | null,
    correlationId?: string,
  ): Promise<ComparisonResult> {
    // ── 1. Master switch ────────────────────────────────────────────────────
    if (!this._enabled) {
      return { type: 'SKIPPED', diffs: [] };
    }

    // ── 2. Sample rate gate ─────────────────────────────────────────────────
    if (this._sampleRate < 1 && Math.random() > this._sampleRate) {
      return { type: 'SKIPPED', diffs: [] };
    }

    // ── 3. Call the legacy reader, measure latency ──────────────────────────
    const legacyStart = Date.now();
    let legacyResult: TResult | null;

    try {
      legacyResult = await this._legacyReader.read(query);
    } catch (err: unknown) {
      const legacyLatencyMs = Date.now() - legacyStart;
      const legacyError = err instanceof Error ? err.message : String(err);

      this._logger.error('dual-read: legacy reader threw an error', {
        label:          this._label,
        correlationId,
        legacyLatencyMs,
        legacyError,
      });

      return { type: 'LEGACY_ERROR', diffs: [], legacyLatencyMs, legacyError };
    }

    const legacyLatencyMs = Date.now() - legacyStart;

    // ── 4. Null / absence checks ────────────────────────────────────────────
    if (newResult === null && legacyResult === null) {
      this._logger.debug('dual-read: both platforms returned null (BOTH_ABSENT)', {
        label: this._label, correlationId, legacyLatencyMs,
      });
      return { type: 'BOTH_ABSENT', diffs: [], legacyLatencyMs };
    }

    if (newResult === null) {
      this._logger.warn('dual-read: new platform returned null but legacy has a result (NEW_ABSENT)', {
        label: this._label, correlationId, legacyLatencyMs,
      });
      return { type: 'NEW_ABSENT', diffs: [], legacyLatencyMs };
    }

    if (legacyResult === null) {
      this._logger.debug('dual-read: legacy platform returned null (LEGACY_ABSENT)', {
        label: this._label, correlationId, legacyLatencyMs,
      });
      return { type: 'LEGACY_ABSENT', diffs: [], legacyLatencyMs };
    }

    // ── 5. Compare ──────────────────────────────────────────────────────────
    const isMatch = this._options.comparator
      ? this._options.comparator(legacyResult, newResult)
      : DualReadComparator.compare(legacyResult, newResult).length === 0;

    if (isMatch) {
      this._logger.debug('dual-read: results match (MATCH)', {
        label: this._label, correlationId, legacyLatencyMs,
      });
      return { type: 'MATCH', diffs: [], legacyLatencyMs };
    }

    // MISMATCH — compute field-level diffs (or empty array when custom comparator used).
    const diffs = this._options.comparator
      ? []
      : DualReadComparator.compare(legacyResult, newResult);

    this._logger.warn('dual-read: results differ (MISMATCH)', {
      label:          this._label,
      correlationId,
      legacyLatencyMs,
      diffCount:      diffs.length,
      diffs,
    });

    return { type: 'MISMATCH', diffs, legacyLatencyMs };
  }
}
