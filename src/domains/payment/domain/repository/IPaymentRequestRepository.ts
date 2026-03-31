import { PaymentRequest } from '../entities/PaymentRequest.entity';
import { PaymentId } from '../value-objects/PaymentId.vo';
import { PaymentStatus } from '../enums/PaymentStatus.enum';

/**
 * Repository interface for the PaymentRequest aggregate.
 *
 * Lives in the **domain layer** — it is an abstract contract, not an
 * implementation. Concrete implementations (Knex-backed, in-memory fake) live
 * in `<domain>/infrastructure/persistence/` and are injected at startup.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   - Load a PaymentRequest aggregate by identity for use-case processing.
 *   - Persist a PaymentRequest after domain methods have been called on it.
 *     The implementation MUST atomically persist all owned PaymentTransaction
 *     records included in `payment.toSnapshot().transactions`.
 *   - Support common query patterns needed by the Payment application layer.
 *   - Maintain an idempotency-key → paymentId index for the create path.
 *
 * ─── Atomicity contract ───────────────────────────────────────────────────────
 *
 *   `save()` MUST atomically write:
 *     1. The updated `payment_requests` row (status, version, timestamps, …).
 *     2. All `payment_transactions` rows belonging to this aggregate
 *        (upsert by transaction ID — new rows inserted, existing rows updated).
 *     3. The idempotency-key index entry if `idempotencyKey` is provided.
 *
 *   If any part fails the entire write must be rolled back.
 *
 * ─── Optimistic concurrency ───────────────────────────────────────────────────
 *
 *   `save()` MUST enforce optimistic locking using the aggregate's `version`
 *   field. If the row was modified since the aggregate was loaded, the
 *   implementation must throw `ConcurrencyConflictException`.
 *
 * ─── Idempotency ──────────────────────────────────────────────────────────────
 *
 *   The application layer generates an idempotency key (e.g. from the caller's
 *   `X-Idempotency-Key` header) and passes it to `save()` on the first write.
 *   Subsequent calls with the same key can be detected via `findByIdempotencyKey()`
 *   before creating a new aggregate.
 *
 *   The key → paymentId mapping must be stored atomically with the aggregate so
 *   a failed first save does not poison the idempotency index.
 *
 * @example
 * // In an application service:
 * const existing = await paymentRepo.findByIdempotencyKey(idempotencyKey);
 * if (existing) return Result.ok(toResponseDto(existing)); // replay
 *
 * const payment = PaymentRequest.create({ ... });
 * await paymentRepo.save(payment, idempotencyKey);
 *
 * const events = payment.pullDomainEvents();
 * await eventBus.publishAll(events);
 */
export interface IPaymentRequestRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Load a PaymentRequest aggregate by its identity.
   *
   * Returns `undefined` when no payment request exists with the given ID.
   * The application layer is responsible for throwing `NotFoundException`.
   *
   * @example
   * const payment = await repo.findById(PaymentId.from(id));
   * if (!payment) throw new NotFoundException('PaymentRequest', id);
   */
  findById(id: PaymentId): Promise<PaymentRequest | undefined>;

  /**
   * Load the PaymentRequest for a given trade.
   *
   * Domain rule: one trade has at most one PaymentRequest.
   * Returns `undefined` when no payment has been initiated for the trade yet.
   *
   * @example
   * const payment = await repo.findByTradeId(trade.id.value);
   * if (payment?.isTerminal) throw new ConflictException('Payment already settled');
   */
  findByTradeId(tradeId: string): Promise<PaymentRequest | undefined>;

  /**
   * Load all PaymentRequests initiated by a given payer (buyer's userId).
   * Returns an empty array when none exist.
   *
   * Results are ordered by `createdAt` descending (most recent first).
   */
  findByPayerId(payerId: string): Promise<PaymentRequest[]>;

  /**
   * Load all PaymentRequests currently in a given status.
   * Primarily used by background jobs (e.g. expiring stale PROCESSING payments).
   *
   * Results are ordered by `createdAt` ascending (oldest first) for FIFO
   * job processing.
   *
   * @param status  The target status to filter by.
   * @param limit   Maximum number of records to return. Defaults to 100.
   */
  findByStatus(status: PaymentStatus, limit?: number): Promise<PaymentRequest[]>;

  /**
   * Look up a PaymentRequest by its idempotency key.
   *
   * Returns `undefined` when no payment is associated with the key.
   * Used by the application layer to detect and replay duplicate create requests.
   *
   * @example
   * const existing = await repo.findByIdempotencyKey(key);
   * if (existing) return Result.ok(toResponseDto(existing)); // idempotent replay
   */
  findByIdempotencyKey(key: string): Promise<PaymentRequest | undefined>;

  /**
   * Check whether a PaymentRequest exists without loading the full aggregate.
   * More efficient than `findById` when only presence is needed.
   */
  existsById(id: PaymentId): Promise<boolean>;

  /**
   * Check whether a PaymentRequest already exists for a given trade.
   * Used as a guard when creating a new payment to prevent duplicates.
   *
   * @example
   * if (await repo.existsByTradeId(tradeId)) {
   *   throw new ConflictException('PaymentRequest already exists for this trade');
   * }
   */
  existsByTradeId(tradeId: string): Promise<boolean>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a PaymentRequest aggregate — handles both INSERT (new) and UPDATE.
   *
   * Implementations MUST:
   *   1. Detect insert vs. update by `payment.toSnapshot().version === 0`.
   *   2. For updates, include `AND version = :currentVersion` in the WHERE clause.
   *   3. Increment the stored version on every successful save.
   *   4. Atomically upsert all PaymentTransaction rows from `toSnapshot().transactions`.
   *   5. If `idempotencyKey` is provided, atomically register the key → ID mapping.
   *   6. Throw `ConcurrencyConflictException` when the version check fails.
   *   7. Throw `DatabaseException` on infrastructure failure.
   *
   * @param payment         The aggregate to persist.
   * @param idempotencyKey  Optional caller-supplied key. Register on the first save
   *                        only; ignored on subsequent saves of the same aggregate.
   *
   * @throws ConcurrencyConflictException on optimistic locking conflict.
   * @throws DatabaseException on infrastructure failure.
   *
   * @example
   * payment.beginAttempt(txId, PaymentMethod.MILEAGE, amount, 'KRW', correlationId);
   * await repo.save(payment);                           // persist state change
   * await eventBus.publishAll(payment.pullDomainEvents()); // then dispatch events
   */
  save(payment: PaymentRequest, idempotencyKey?: string): Promise<void>;
}
