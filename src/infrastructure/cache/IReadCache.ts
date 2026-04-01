/**
 * IReadCache — generic read-through cache interface.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. Read optimization ONLY — the cache is never the source of truth.
 *      A cache miss simply falls through to the underlying data source.
 *      A cache hit returns stale data that is "good enough" for display.
 *
 *   2. No correctness assumptions — callers must never assume cached data
 *      is current. All writes go directly to the repository; the cache
 *      is invalidated after writes, not written to.
 *
 *   3. Explicit invalidation — the cache does not self-invalidate based
 *      on time alone (though TTL is supported). Domain events or use
 *      cases explicitly call invalidate() after mutations.
 *
 *   4. No domain leakage — the cache stores serialised DTOs (plain objects),
 *      never domain entities or aggregates. The domain layer is unaware
 *      that caching exists.
 *
 *   5. Graceful degradation — cache failures (get/set/invalidate) must
 *      never break the read path. A failed cache is equivalent to a miss.
 *
 * @typeParam T The cached value type (typically a read model DTO).
 */
export interface IReadCache<T> {
  /**
   * Retrieve a cached value by key.
   * Returns undefined on miss (key not found or expired).
   * Must never throw — return undefined on any error.
   */
  get(key: string): Promise<T | undefined>;

  /**
   * Store a value in the cache.
   * @param key     Cache key.
   * @param value   The value to cache.
   * @param ttlMs   Optional time-to-live in milliseconds. After TTL, the
   *                entry is considered expired and get() returns undefined.
   *                When omitted, the implementation's default TTL applies.
   */
  set(key: string, value: T, ttlMs?: number): Promise<void>;

  /**
   * Explicitly remove a cached entry.
   * Called after a mutation to ensure stale data is not served.
   * No-op if the key doesn't exist. Must never throw.
   */
  invalidate(key: string): Promise<void>;

  /**
   * Invalidate multiple keys at once.
   * Useful when a batch operation affects multiple cached entries.
   */
  invalidateMany(keys: readonly string[]): Promise<void>;

  /**
   * Remove ALL entries from the cache.
   * Use sparingly — typically for deployment or emergency cache flush.
   */
  clear(): Promise<void>;

  /**
   * Check whether a key exists and is not expired.
   * Useful for diagnostics; callers should not branch on this for correctness.
   */
  has(key: string): Promise<boolean>;
}
