/**
 * Status lifecycle of a PaymentRequest idempotency record.
 *
 *   PROCESSING ──→ COMPLETED   (use case succeeded — response cached for replay)
 *   PROCESSING ──→ FAILED      (use case failed — key may be reused for retry)
 *
 * Expired records (expiresAt < now) are treated as absent by the repository and
 * service, allowing the key to be recycled regardless of its terminal status.
 */
export type IdempotencyRecordStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED';

/**
 * Plain, serialisable record stored by IPaymentIdempotencyRepository.
 *
 * ─── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *   1. PaymentIdempotencyService.beginProcessing(key, paymentId)
 *      → writes a PROCESSING record.
 *
 *   2a. Use case succeeds → service.complete(key, JSON.stringify(responseDto))
 *       → record transitions to COMPLETED; cachedPayload is stored.
 *
 *   2b. Use case fails → service.fail(key)
 *       → record transitions to FAILED; cachedPayload remains null.
 *
 *   3. Subsequent requests with the same key within TTL:
 *      - PROCESSING → return 409 IN_FLIGHT (another request is in progress).
 *      - COMPLETED  → return cached response (idempotent replay).
 *      - FAILED     → allow retry (beginProcessing recycles the record).
 *
 * ─── In-flight protection ─────────────────────────────────────────────────────
 *
 *   The PROCESSING state guards against a burst of concurrent duplicate requests
 *   that arrive before the first request has finished. Without this, all requests
 *   would pass the "key not found" check and race to create PaymentRequests.
 *
 * ─── TTL ─────────────────────────────────────────────────────────────────────
 *
 *   The `expiresAt` field signals when the key may be recycled. The repository's
 *   `findByKey()` MUST return `undefined` for expired records. Background jobs
 *   call `deleteExpired()` to prune the table.
 *
 * ─── Persistence mapping (Knex) ───────────────────────────────────────────────
 *
 *   Table: `payment_idempotency_keys`
 *
 *   | Column          | DB type        | Notes                              |
 *   |-----------------|----------------|------------------------------------|
 *   | key             | varchar(255) PK| Indexed for point lookups          |
 *   | payment_id      | uuid           | FK → payment_requests.id           |
 *   | status          | varchar(20)    | PROCESSING | COMPLETED | FAILED    |
 *   | cached_payload  | text           | JSON string, nullable              |
 *   | created_at      | timestamptz    |                                    |
 *   | processed_at    | timestamptz    | Nullable — set on COMPLETED/FAILED |
 *   | expires_at      | timestamptz    | Indexed for pruning queries        |
 */
export interface IdempotencyRecord {
  /**
   * The raw idempotency key string (value of IdempotencyKey.value).
   * Acts as the primary key in the persistence table.
   */
  readonly key: string;

  /**
   * The PaymentRequest ID created for this idempotency key.
   * Used to correlate the record back to the aggregate.
   */
  readonly paymentId: string;

  readonly status: IdempotencyRecordStatus;

  /**
   * JSON-serialised success response payload.
   *
   * Set by complete() after the use case succeeds. Returned verbatim to all
   * subsequent requests with the same key (idempotent replay).
   *
   * null when status is PROCESSING or FAILED.
   */
  readonly cachedPayload: string | null;

  /** When the PROCESSING record was first created. */
  readonly createdAt: Date;

  /**
   * When the record transitioned to COMPLETED or FAILED.
   * null while still PROCESSING.
   */
  readonly processedAt: Date | null;

  /**
   * After this timestamp the record is treated as absent by the repository.
   * Allows the key to be safely recycled after the TTL window.
   * Default: 24 hours after createdAt.
   */
  readonly expiresAt: Date;
}
