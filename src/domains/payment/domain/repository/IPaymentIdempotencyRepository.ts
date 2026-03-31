import { IdempotencyRecord } from '../idempotency/IdempotencyRecord';

/**
 * Repository interface for PaymentRequest idempotency records.
 *
 * Lives in the **domain layer** as an abstract contract. Implementations live in
 * `infrastructure/persistence/` and are injected at startup.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   - Store, retrieve, and update IdempotencyRecord instances.
 *   - Enforce TTL semantics: `findByKey()` MUST return `undefined` for expired records.
 *   - Provide a pruning hook via `deleteExpired()` for background maintenance.
 *
 * ─── Concurrency guarantee (production) ──────────────────────────────────────
 *
 *   In the Knex implementation, `save()` for a new key MUST be an atomic
 *   INSERT … ON CONFLICT DO NOTHING (or equivalent). This prevents two
 *   concurrent requests from both "winning" the initial PROCESSING write.
 *   The service's pre-check + save sequence is safe under Node's single-threaded
 *   model for in-memory tests, but requires a DB-level unique constraint in
 *   production.
 *
 * ─── No write restrictions on the repository ─────────────────────────────────
 *
 *   The repository performs a plain upsert on `save()`. Business rules about
 *   which status transitions are permitted are enforced by PaymentIdempotencyService,
 *   not by this interface. This keeps the repository free of domain logic.
 *
 * @example
 * // In PaymentIdempotencyService.beginProcessing():
 * const existing = await repo.findByKey(key.value); // undefined if fresh/expired
 * if (existing?.status === 'PROCESSING') { ... reject ... }
 *
 * await repo.save({ key: key.value, paymentId, status: 'PROCESSING', ... });
 */
export interface IPaymentIdempotencyRepository {
  /**
   * Look up an idempotency record by its key.
   *
   * Returns `undefined` in two cases:
   *   1. No record has ever been saved for this key.
   *   2. A record exists but its `expiresAt` is before the current time
   *      (expired records are logically absent).
   *
   * Implementations MUST apply the TTL filter here — callers should never
   * need to check `expiresAt` themselves.
   */
  findByKey(key: string): Promise<IdempotencyRecord | undefined>;

  /**
   * Upsert an idempotency record.
   *
   * - If no record exists for `record.key`: INSERT.
   * - If a record already exists for `record.key`: REPLACE (full row update).
   *
   * The service layer is responsible for calling this at the correct times
   * (beginProcessing → complete / fail). The repository applies no business
   * logic guards — it is a pure persistence mechanism.
   *
   * Implementations MUST clone or serialise the record to prevent callers
   * from mutating the stored state through shared references.
   */
  save(record: IdempotencyRecord): Promise<void>;

  /**
   * Delete all records whose `expiresAt` is strictly before the current time.
   *
   * Returns the number of records deleted. Call this from a periodic background
   * job (e.g. every hour) to keep the idempotency table small.
   *
   * @example
   * // In a maintenance cron job:
   * const deleted = await idempotencyRepo.deleteExpired();
   * logger.info(`Pruned ${deleted} expired idempotency records`);
   */
  deleteExpired(): Promise<number>;
}
