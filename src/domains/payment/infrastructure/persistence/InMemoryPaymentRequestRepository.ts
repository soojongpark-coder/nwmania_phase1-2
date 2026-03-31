import { PaymentRequest, PaymentRequestSnapshot } from '../../domain/entities/PaymentRequest.entity';
import { PaymentTransactionSnapshot } from '../../domain/entities/PaymentTransaction.entity';
import { PaymentId } from '../../domain/value-objects/PaymentId.vo';
import { PaymentStatus } from '../../domain/enums/PaymentStatus.enum';
import { IPaymentRequestRepository } from '../../domain/repository/IPaymentRequestRepository';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * In-memory implementation of IPaymentRequestRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   A test double for use in:
 *     - Unit tests of Payment application services.
 *     - Integration tests that focus on domain + application logic without
 *       requiring a live database.
 *
 *   NOT a production implementation. Never register in the production DI container.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Stores snapshots (plain objects), not entity instances, so tests cannot
 *     accidentally share mutable state — mimicking the real load-from-DB cycle.
 *
 *   - Deep-clones snapshots on both write (save) and read (findById) to prevent
 *     mutations in one test from affecting another.
 *
 *   - Enforces optimistic concurrency via the snapshot's `version` field,
 *     identical to how the Knex implementation will behave.
 *
 *   - Owns all PaymentTransaction rows as a nested array within each snapshot
 *     (matching the `toSnapshot().transactions` structure). The companion
 *     `InMemoryPaymentTransactionRepository` reads directly from this store —
 *     no separate transaction store is needed.
 *
 *   - Maintains a sidecar `_idempotencyKeys` map (key → paymentId) written
 *     atomically inside `save()`. `findByIdempotencyKey` uses this map.
 *
 * ─── Usage in tests ───────────────────────────────────────────────────────────
 *
 * @example
 * let paymentRepo: InMemoryPaymentRequestRepository;
 * let txRepo: InMemoryPaymentTransactionRepository;
 *
 * beforeEach(() => {
 *   paymentRepo = new InMemoryPaymentRequestRepository();
 *   txRepo      = new InMemoryPaymentTransactionRepository(paymentRepo);
 * });
 *
 * it('should save and reload a payment', async () => {
 *   const payment = PaymentRequest.create({ ... });
 *   await paymentRepo.save(payment);
 *
 *   const loaded = await paymentRepo.findById(payment.id);
 *   expect(loaded?.status).toBe(PaymentStatus.PENDING);
 * });
 */
export class InMemoryPaymentRequestRepository implements IPaymentRequestRepository {
  /**
   * Payment request snapshots keyed by paymentId string.
   * Exposed as readonly for test inspection and for use by
   * InMemoryPaymentTransactionRepository — do NOT mutate from outside.
   */
  readonly _store = new Map<string, PaymentRequestSnapshot>();

  /**
   * Idempotency-key → paymentId index.
   * Written atomically inside save() when `idempotencyKey` is provided.
   * Exposed for test inspection.
   */
  readonly _idempotencyKeys = new Map<string, string>();

  // ─── Reads ──────────────────────────────────────────────────────────────────

  async findById(id: PaymentId): Promise<PaymentRequest | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    return PaymentRequest.reconstitute(this._cloneSnapshot(snapshot));
  }

  async findByTradeId(tradeId: string): Promise<PaymentRequest | undefined> {
    for (const snapshot of this._store.values()) {
      if (snapshot.tradeId === tradeId) {
        return PaymentRequest.reconstitute(this._cloneSnapshot(snapshot));
      }
    }
    return undefined;
  }

  async findByPayerId(payerId: string): Promise<PaymentRequest[]> {
    return this._queryStore(
      (s) => s.payerId === payerId,
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(), // newest first
    );
  }

  async findByStatus(status: PaymentStatus, limit = 100): Promise<PaymentRequest[]> {
    return this._queryStore(
      (s) => s.status === status,
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(), // oldest first for job processing
      limit,
    );
  }

  async findByIdempotencyKey(key: string): Promise<PaymentRequest | undefined> {
    const paymentId = this._idempotencyKeys.get(key);
    if (!paymentId) return undefined;
    const snapshot = this._store.get(paymentId);
    if (!snapshot) return undefined;
    return PaymentRequest.reconstitute(this._cloneSnapshot(snapshot));
  }

  async existsById(id: PaymentId): Promise<boolean> {
    return this._store.has(id.value);
  }

  async existsByTradeId(tradeId: string): Promise<boolean> {
    for (const snapshot of this._store.values()) {
      if (snapshot.tradeId === tradeId) return true;
    }
    return false;
  }

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a PaymentRequest aggregate.
   *
   * Insert path  (version === 0): stores the snapshot with version 1.
   * Update path  (version > 0):   verifies the stored version matches the
   *                                entity's version before overwriting.
   *
   * If `idempotencyKey` is provided, registers the key → paymentId mapping
   * atomically with the snapshot write.
   *
   * @throws ConcurrencyConflictException when the stored version does not match.
   */
  async save(payment: PaymentRequest, idempotencyKey?: string): Promise<void> {
    const snapshot = payment.toSnapshot();
    const existing = this._store.get(snapshot.id);

    if (!existing) {
      // First save — store with version 1.
      this._store.set(snapshot.id, this._cloneSnapshot({ ...snapshot, version: 1 }));
    } else {
      // Optimistic concurrency check: snapshot version must match stored version.
      if (existing.version !== snapshot.version) {
        throw new ConcurrencyConflictException('PaymentRequest', snapshot.id);
      }
      this._store.set(
        snapshot.id,
        this._cloneSnapshot({ ...snapshot, version: existing.version + 1 }),
      );
    }

    // Atomically register the idempotency key if provided.
    if (idempotencyKey) {
      this._idempotencyKeys.set(idempotencyKey, snapshot.id);
    }
  }

  // ─── Test helpers ────────────────────────────────────────────────────────────

  /**
   * Seed the store with a pre-built aggregate without going through save().
   * Useful for setting up complex test preconditions in a single line.
   * The payment is stored at version 1 (as if already persisted once).
   *
   * @example
   * repo.seed(PaymentRequest.reconstitute({
   *   id: '...', status: PaymentStatus.PROCESSING, version: 2, ...
   * }));
   */
  seed(payment: PaymentRequest): void {
    const snapshot = payment.toSnapshot();
    this._store.set(
      snapshot.id,
      this._cloneSnapshot({ ...snapshot, version: Math.max(snapshot.version, 1) }),
    );
  }

  /** Return the number of payment requests currently in the store. */
  get size(): number {
    return this._store.size;
  }

  /** Remove all entries. Call in beforeEach to guarantee test isolation. */
  clear(): void {
    this._store.clear();
    this._idempotencyKeys.clear();
  }

  // ─── Private helpers ─────────────────────────────────────────────────────────

  /**
   * Deep-clone a PaymentRequestSnapshot so stored and loaded objects share
   * no references. Dates and nested transaction arrays are explicitly cloned.
   */
  private _cloneSnapshot(s: PaymentRequestSnapshot): PaymentRequestSnapshot {
    return {
      ...s,
      createdAt:    new Date(s.createdAt.getTime()),
      updatedAt:    new Date(s.updatedAt.getTime()),
      transactions: s.transactions.map((tx) => this._cloneTxSnapshot(tx)),
    };
  }

  /**
   * Deep-clone a single PaymentTransactionSnapshot.
   * All nullable Date fields are handled explicitly.
   */
  _cloneTxSnapshot(tx: PaymentTransactionSnapshot): PaymentTransactionSnapshot {
    return {
      ...tx,
      createdAt:   new Date(tx.createdAt.getTime()),
      updatedAt:   new Date(tx.updatedAt.getTime()),
      submittedAt: tx.submittedAt ? new Date(tx.submittedAt.getTime()) : null,
      succeededAt: tx.succeededAt ? new Date(tx.succeededAt.getTime()) : null,
      failedAt:    tx.failedAt    ? new Date(tx.failedAt.getTime())    : null,
      cancelledAt: tx.cancelledAt ? new Date(tx.cancelledAt.getTime()) : null,
    };
  }

  /**
   * Filter, sort, and optionally limit the store, returning reconstituted
   * PaymentRequest aggregates.
   */
  private _queryStore(
    predicate: (s: PaymentRequestSnapshot) => boolean,
    comparator: (a: PaymentRequestSnapshot, b: PaymentRequestSnapshot) => number,
    limit?: number,
  ): PaymentRequest[] {
    const snapshots = Array.from(this._store.values())
      .filter(predicate)
      .sort(comparator);

    const limited = limit !== undefined ? snapshots.slice(0, limit) : snapshots;
    return limited.map((s) => PaymentRequest.reconstitute(this._cloneSnapshot(s)));
  }
}
