/**
 * Status of an idempotency record.
 *
 *   PROCESSING → operation is currently executing (reject concurrent duplicates)
 *   COMPLETED  → operation finished successfully (replay cached result)
 *   FAILED     → operation failed (allow retry)
 */
export type OperationIdempotencyStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED';

/**
 * A stored idempotency record.
 */
export interface OperationIdempotencyRecord {
  /** The idempotency key (unique per operation type + caller). */
  readonly key: string;

  /** Which operation this record belongs to (e.g. 'payment.process', 'wallet.reserve'). */
  readonly operationType: string;

  readonly status: OperationIdempotencyStatus;

  /** JSON-serialised result for replay on COMPLETED. null otherwise. */
  readonly cachedResult: string | null;

  readonly createdAt: Date;
  readonly processedAt: Date | null;
  readonly expiresAt: Date;
}

/**
 * IOperationIdempotencyStore — persistence abstraction for operation
 * idempotency records.
 *
 * Compatible with PostgreSQL (INSERT ... ON CONFLICT), Redis (SETNX),
 * or in-memory (for tests).
 *
 * ─── Production requirement ──────────────────────────────────────────────────
 *
 *   `acquire()` MUST be atomic at the storage level:
 *   - PostgreSQL: INSERT ... ON CONFLICT (key, operation_type) DO NOTHING
 *   - Redis: SET key NX EX ttl
 *
 *   This prevents two concurrent requests from both acquiring the lock.
 */
export interface IOperationIdempotencyStore {
  /**
   * Attempt to acquire the idempotency lock for a key.
   *
   * Returns:
   *   - { acquired: true } if this is the first request (PROCESSING record created)
   *   - { acquired: false, existing } if a record already exists
   *
   * The caller inspects `existing.status` to decide:
   *   - PROCESSING → reject (409, another request in flight)
   *   - COMPLETED → replay cached result
   *   - FAILED → allow retry (delete and re-acquire)
   */
  acquire(
    key: string,
    operationType: string,
    ttlMs: number,
  ): Promise<
    | { acquired: true }
    | { acquired: false; existing: OperationIdempotencyRecord }
  >;

  /**
   * Mark an operation as successfully completed and cache the result.
   */
  complete(key: string, operationType: string, result: string): Promise<void>;

  /**
   * Mark an operation as failed (allows retry with the same key).
   */
  fail(key: string, operationType: string): Promise<void>;

  /**
   * Look up a record (for diagnostics / admin inspection).
   */
  findByKey(key: string, operationType: string): Promise<OperationIdempotencyRecord | undefined>;

  /**
   * Delete expired records (background maintenance).
   */
  deleteExpired(): Promise<number>;
}
