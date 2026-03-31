/**
 * DualReadOptions — configuration for a single `DualReadComparisonService` instance.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Controls whether comparisons run, how often they run (sampling), and
 *   optionally overrides the default field-by-field comparator with a custom
 *   equality function suited to a specific DTO type.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   enabled      — Master switch. When `false` the comparison service returns
 *                  SKIPPED immediately and never calls the legacy reader.
 *                  @default true
 *
 *   sampleRate   — Fraction of calls that actually perform the legacy read.
 *                  Must be in [0, 1]. 0 → never, 1 → always.
 *                  Out-of-range values are clamped silently.
 *                  @default 1
 *
 *   comparator   — Optional custom equality function. When provided, the service
 *                  calls this instead of the recursive `DualReadComparator`.
 *                  Return `true` when the two results are considered equal
 *                  (MATCH), `false` for any inequality (MISMATCH, no field-level
 *                  diffs are produced in that case).
 *                  Useful when the DTO contains fields that should be ignored
 *                  (e.g. server-generated timestamps) or when a loose equality
 *                  check is preferred over strict deep equality.
 *
 *   label        — Short string added to every structured log entry produced by
 *                  this service instance. Helps identify the source bounded
 *                  context in aggregated logs.
 *                  @example 'trade-read' | 'payment-read' | 'wallet-read'
 *
 * @example
 * // Phase 1 — disabled, placeholder only
 * const opts: DualReadOptions = { enabled: false, label: 'trade-read' };
 *
 * // Phase 2 — enabled with 5% sample rate
 * const opts: DualReadOptions = { enabled: true, sampleRate: 0.05, label: 'trade-read' };
 *
 * // Phase 2 — custom comparator that ignores timestamps
 * const opts: DualReadOptions<TradeDto> = {
 *   enabled: true,
 *   sampleRate: 0.1,
 *   label: 'trade-read',
 *   comparator: (legacy, newVal) =>
 *     legacy.id === newVal.id && legacy.state === newVal.state,
 * };
 */
export interface DualReadOptions<TResult = unknown> {
  /**
   * Master enable switch.
   * When `false` the comparison is skipped entirely — the legacy reader is
   * never called and no log entry is written.
   * @default true
   */
  readonly enabled?: boolean;

  /**
   * Fraction of requests that perform the legacy read and comparison.
   * Range: 0 (never compare) … 1 (always compare).
   * Values outside [0, 1] are clamped to the nearest bound.
   * @default 1
   */
  readonly sampleRate?: number;

  /**
   * Custom equality predicate.
   * When omitted the service uses `DualReadComparator` for a deep field-by-field
   * diff. When provided, `true` → MATCH, `false` → MISMATCH (no diffs array).
   */
  readonly comparator?: (legacy: TResult, newValue: TResult) => boolean;

  /**
   * Short label identifying the bounded context.
   * Included in every structured log entry for easy filtering.
   */
  readonly label?: string;
}
