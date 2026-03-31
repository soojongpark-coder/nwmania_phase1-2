import { ILegacyReader } from './ILegacyReader';

/**
 * NoOpLegacyReader — placeholder implementation of ILegacyReader.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Use this when legacy integration has not yet been wired. The comparison
 *   service will receive `null` for every legacy read and record LEGACY_ABSENT
 *   outcomes — no MISMATCH noise is produced, and the primary read path is
 *   completely unaffected.
 *
 *   This allows the full comparison infrastructure (service, options, logging)
 *   to be integrated into the DI container and tested before any real legacy
 *   system is connected.
 *
 * ─── When to replace ──────────────────────────────────────────────────────────
 *
 *   Once the legacy API or database is accessible, implement `ILegacyReader`
 *   for each bounded context and swap the binding in the container. The
 *   comparison service and its callers need no changes.
 *
 * @example
 * // Wire as placeholder in container:
 * const tradeComparisonService = new DualReadComparisonService(
 *   new NoOpLegacyReader(),
 *   logger,
 *   { enabled: false },  // also disable until ready
 * );
 *
 * // Later, replace with real implementation:
 * const tradeComparisonService = new DualReadComparisonService(
 *   new LegacyTradeApiReader(legacyClient),
 *   logger,
 *   { enabled: true, sampleRate: 0.05 },
 * );
 */
export class NoOpLegacyReader<TQuery, TResult> implements ILegacyReader<TQuery, TResult> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async read(_query: TQuery): Promise<TResult | null> {
    // Always return null — no legacy system is connected.
    // DualReadComparisonService treats this as LEGACY_ABSENT (not an error).
    return null;
  }
}
