import { IReadCache } from './IReadCache';

interface CacheEntry<T> {
  value:     T;
  expiresAt: number; // epoch ms; Infinity = no expiry
}

/**
 * InMemoryReadCache — simple Map-backed cache with TTL support.
 *
 * Suitable for single-process development and testing.
 * Not suitable for multi-instance production deployments (use Redis).
 *
 * Expired entries are lazily evicted on access (no background timer).
 */
export class InMemoryReadCache<T> implements IReadCache<T> {
  private readonly _store:      Map<string, CacheEntry<T>> = new Map();
  private readonly _defaultTtl: number;

  /** @param defaultTtlMs Default TTL in milliseconds. 0 = no default expiry. */
  constructor(defaultTtlMs: number = 5 * 60 * 1_000) {
    this._defaultTtl = defaultTtlMs;
  }

  async get(key: string): Promise<T | undefined> {
    const entry = this._store.get(key);
    if (!entry) return undefined;

    if (Date.now() > entry.expiresAt) {
      this._store.delete(key);
      return undefined;
    }

    return entry.value;
  }

  async set(key: string, value: T, ttlMs?: number): Promise<void> {
    const ttl = ttlMs ?? this._defaultTtl;
    const expiresAt = ttl > 0 ? Date.now() + ttl : Infinity;
    this._store.set(key, { value, expiresAt });
  }

  async invalidate(key: string): Promise<void> {
    this._store.delete(key);
  }

  async invalidateMany(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this._store.delete(key);
    }
  }

  async clear(): Promise<void> {
    this._store.clear();
  }

  async has(key: string): Promise<boolean> {
    const entry = this._store.get(key);
    if (!entry) return false;
    if (Date.now() > entry.expiresAt) {
      this._store.delete(key);
      return false;
    }
    return true;
  }

  /** Current number of entries (including possibly expired). For diagnostics. */
  get size(): number {
    return this._store.size;
  }
}
