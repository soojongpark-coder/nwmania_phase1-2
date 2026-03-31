/**
 * ILegacyReader — the legacy-platform side of a dual-read comparison.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During migration, `DualReadComparisonService` calls this port to fetch the
 *   same data from the legacy platform that was just read from the new platform.
 *   The two results are then compared field-by-field and differences are logged.
 *
 * ─── No hard dependency ───────────────────────────────────────────────────────
 *
 *   The comparison infrastructure does NOT import any legacy code. All legacy
 *   integration is isolated behind this thin interface. Providing an
 *   implementation is optional:
 *
 *   - Before legacy integration is wired: inject `NoOpLegacyReader`.
 *     The service will always get `null` back and report LEGACY_ABSENT,
 *     producing no MISMATCH noise while placeholder code is in place.
 *
 *   - Once the legacy API or repository is available: implement this interface
 *     and swap it into the DI container. No changes to the comparison service
 *     or its callers.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   `read()` SHOULD:
 *   - Return `null` when the legacy platform has no record for this query.
 *   - Return the result in a shape compatible with the new platform's DTO
 *     (field names and types should match so the comparator can diff them).
 *
 *   `read()` MAY throw — the comparison service catches all errors and records
 *   them as `LEGACY_ERROR` outcomes without affecting the primary read result.
 *
 * ─── Type parameters ──────────────────────────────────────────────────────────
 *
 *   TQuery  — The query object forwarded from the new platform reader.
 *             Often a simple `{ id: string }` wrapper.
 *
 *   TResult — The result type. Should be structurally compatible with the
 *             new platform DTO so field-level diffs are meaningful.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   NoOpLegacyReader<TQuery, TResult>  — Always returns null (placeholder).
 *
 *   (Phase 2) HttpLegacyReader         — Calls a legacy REST endpoint.
 *   (Phase 2) DbLegacyReader           — Reads from the legacy database directly.
 *
 * @example
 * // Implement for a specific bounded context:
 * class LegacyTradeApiReader implements ILegacyReader<{ tradeId: string }, AdminTradeDto> {
 *   async read({ tradeId }): Promise<AdminTradeDto | null> {
 *     const resp = await this._legacyClient.getTrade(tradeId);
 *     if (!resp) return null;
 *     return mapLegacyTradeToDto(resp);
 *   }
 * }
 */
export interface ILegacyReader<TQuery, TResult> {
  /**
   * Fetch the equivalent record from the legacy platform for the given query.
   *
   * @param query — The same query that was used for the new platform read.
   * @returns       The legacy result (shaped to match the new platform DTO),
   *                or `null` if the legacy platform has no record.
   *                May throw — the caller handles errors gracefully.
   */
  read(query: TQuery): Promise<TResult | null>;
}
