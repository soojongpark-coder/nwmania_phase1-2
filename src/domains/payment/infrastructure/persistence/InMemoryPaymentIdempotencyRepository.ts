import { IPaymentIdempotencyRepository } from '../../domain/repository/IPaymentIdempotencyRepository';
import { IdempotencyRecord } from '../../domain/idempotency/IdempotencyRecord';

/**
 * In-memory implementation of IPaymentIdempotencyRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Test double for use in:
 *     - Unit tests of PaymentIdempotencyService and Payment use cases.
 *     - Integration tests that focus on domain + application logic without
 *       requiring a live database or external cache.
 *
 *   NOT a production implementation. Never register in the production DI container.
 *
 * ─── TTL semantics ────────────────────────────────────────────────────────────
 *
 *   `findByKey()` returns `undefined` for records whose `expiresAt < Date.now()`,
 *   matching the contract of IPaymentIdempotencyRepository. This allows tests to
 *   verify TTL behaviour by creating records with past `expiresAt` values.
 *
 * ─── No external dependencies ─────────────────────────────────────────────────
 *
 *   Uses a plain `Map<string, IdempotencyRecord>`. Suitable for Phase 1 where
 *   no Redis or Memcached cluster is available.
 *
 * @example
 * const repo    = new InMemoryPaymentIdempotencyRepository();
 * const service = new PaymentIdempotencyService(repo);
 *
 * const check = await service.check(IdempotencyKey.from('key-123'));
 * expect(check.type).toBe('FRESH');
 */
export class InMemoryPaymentIdempotencyRepository implements IPaymentIdempotencyRepository {
  /**
   * Internal store: maps idempotency key string → record.
   * Exposed as readonly for test inspection — do NOT mutate from outside.
   */
  readonly _store = new Map<string, IdempotencyRecord>();

  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Look up an idempotency record by key.
   *
   * Returns `undefined` when:
   *   - No record exists for the key.
   *   - The record exists but has expired (`expiresAt < now`).
   */
  async findByKey(key: string): Promise<IdempotencyRecord | undefined> {
    const record = this._store.get(key);
    if (!record) return undefined;

    // Treat expired records as absent — same semantics as the SQL implementation.
    if (record.expiresAt.getTime() <= Date.now()) return undefined;

    return this._clone(record);
  }

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Upsert an idempotency record.
   * The stored copy is always a deep clone — callers cannot mutate stored state.
   */
  async save(record: IdempotencyRecord): Promise<void> {
    this._store.set(record.key, this._clone(record));
  }

  /**
   * Delete all records whose `expiresAt` is before the current time.
   * Returns the number of records deleted.
   */
  async deleteExpired(): Promise<number> {
    const now = Date.now();
    let count = 0;

    for (const [key, record] of this._store) {
      if (record.expiresAt.getTime() <= now) {
        this._store.delete(key);
        count++;
      }
    }

    return count;
  }

  // ─── Test helpers ────────────────────────────────────────────────────────────

  /** Number of records currently in the store (including expired). */
  get size(): number {
    return this._store.size;
  }

  /** Remove all records. Call in beforeEach for test isolation. */
  clear(): void {
    this._store.clear();
  }

  // ─── Private helpers ─────────────────────────────────────────────────────────

  /**
   * Deep-clone a record so stored and returned objects share no references.
   * Date objects are reconstructed to prevent callers from mutating stored dates.
   */
  private _clone(r: IdempotencyRecord): IdempotencyRecord {
    return {
      key:           r.key,
      paymentId:     r.paymentId,
      status:        r.status,
      cachedPayload: r.cachedPayload,
      createdAt:     new Date(r.createdAt.getTime()),
      processedAt:   r.processedAt ? new Date(r.processedAt.getTime()) : null,
      expiresAt:     new Date(r.expiresAt.getTime()),
    };
  }
}
