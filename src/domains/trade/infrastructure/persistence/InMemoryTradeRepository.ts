import { Trade, TradeSnapshot } from '../../domain/entities/Trade.entity';
import { TradeId } from '../../domain/value-objects/TradeId.vo';
import { TradeState } from '../../domain/enums/TradeState.enum';
import { ITradeRepository } from '../../domain/repository/ITradeRepository';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * In-memory implementation of ITradeRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   A test double for use in:
 *     - Unit tests of application services (inject instead of a real DB repo).
 *     - Integration tests that focus on domain + application logic without
 *       requiring a live database.
 *
 *   It is NOT a production implementation. Never register it in the production
 *   DI container.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Stores snapshots (plain objects) rather than entity instances.
 *     This prevents tests from sharing mutable state between operations,
 *     mimicking the load-from-DB / save-to-DB cycle.
 *
 *   - Deep-clones snapshots on both write (save) and read (findById).
 *     A test that mutates a loaded entity does not affect the stored snapshot.
 *
 *   - Enforces optimistic concurrency using the snapshot's version field,
 *     identical to how the Knex implementation will behave.
 *
 *   - All methods are async (return Promises) so application service code
 *     written against this fake compiles and runs against the real implementation
 *     without changes.
 *
 * ─── Usage in tests ───────────────────────────────────────────────────────────
 *
 * @example
 * // In a test file:
 * let repo: InMemoryTradeRepository;
 *
 * beforeEach(() => {
 *   repo = new InMemoryTradeRepository();
 * });
 *
 * it('should save and reload a trade', async () => {
 *   const trade = Trade.create({ ... });
 *   await repo.save(trade);
 *
 *   const loaded = await repo.findById(trade.id);
 *   expect(loaded?.state).toBe(TradeState.PENDING);
 * });
 *
 * // Seed pre-existing state:
 * it('should find active trades for user', async () => {
 *   const trade = Trade.create({ buyerId: 'usr_1', ... });
 *   await repo.save(trade);
 *   const active = await repo.findActiveByUserId('usr_1');
 *   expect(active).toHaveLength(1);
 * });
 */
export class InMemoryTradeRepository implements ITradeRepository {
  /**
   * Internal store: maps trade ID string → snapshot (plain object).
   * Exposed as `readonly` for test inspection — do NOT mutate from outside.
   */
  readonly _store = new Map<string, TradeSnapshot>();

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async findById(id: TradeId): Promise<Trade | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    // Return a reconstituted entity from a deep clone — not the stored reference.
    return Trade.reconstitute(this.cloneSnapshot(snapshot));
  }

  async findByBuyerId(buyerId: string): Promise<Trade[]> {
    return this.queryStore(
      (s) => s.buyerId === buyerId,
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(), // newest first
    );
  }

  async findBySellerId(sellerId: string): Promise<Trade[]> {
    return this.queryStore(
      (s) => s.sellerId === sellerId,
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async findActiveByUserId(userId: string): Promise<Trade[]> {
    const terminalStates: TradeState[] = [TradeState.COMPLETED, TradeState.CANCELLED];
    return this.queryStore(
      (s) =>
        (s.buyerId === userId || s.sellerId === userId) &&
        !terminalStates.includes(s.state),
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  async findByState(state: TradeState, limit = 100): Promise<Trade[]> {
    return this.queryStore(
      (s) => s.state === state,
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(), // oldest first for job processing
      limit,
    );
  }

  async existsById(id: TradeId): Promise<boolean> {
    return this._store.has(id.value);
  }

  // ─── Writes ────────────────────────────────────────────────────────────────

  /**
   * Save a trade aggregate.
   *
   * Insert path  (version === 0): stores the snapshot and sets version to 1.
   * Update path  (version > 0):   verifies the stored version matches the
   *                                entity's version before overwriting.
   *
   * @throws ConcurrencyConflictException when the stored version does not match.
   */
  async save(trade: Trade): Promise<void> {
    const snapshot = trade.toSnapshot();
    const existing = this._store.get(snapshot.id);

    if (!existing) {
      // First save — store with version 1.
      this._store.set(snapshot.id, this.cloneSnapshot({ ...snapshot, version: 1 }));
      return;
    }

    // Optimistic concurrency check: the snapshot's version must match what is stored.
    if (existing.version !== snapshot.version) {
      throw new ConcurrencyConflictException('Trade', snapshot.id);
    }

    // Overwrite the stored snapshot with the new state, incrementing the version.
    this._store.set(
      snapshot.id,
      this.cloneSnapshot({ ...snapshot, version: existing.version + 1 }),
    );
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  /**
   * Seed the store with a pre-built trade without going through save().
   * Useful for setting up complex test preconditions in a single line.
   *
   * @example
   * repo.seed(Trade.reconstitute({
   *   id: '...', state: TradeState.IN_ESCROW, version: 2, ...
   * }));
   */
  seed(trade: Trade): void {
    const snapshot = trade.toSnapshot();
    // Ensure version is at least 1 when seeding (as if it was previously saved).
    this._store.set(
      snapshot.id,
      this.cloneSnapshot({ ...snapshot, version: Math.max(snapshot.version, 1) }),
    );
  }

  /** Return the number of trades currently in the store. */
  get size(): number {
    return this._store.size;
  }

  /** Remove all entries. Call in beforeEach to guarantee test isolation. */
  clear(): void {
    this._store.clear();
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  /**
   * Deep-clone a snapshot so stored and loaded objects share no references.
   * Dates are explicitly reconstructed to avoid shared mutable Date instances.
   */
  private cloneSnapshot(s: TradeSnapshot): TradeSnapshot {
    return {
      ...s,
      createdAt: new Date(s.createdAt.getTime()),
      updatedAt: new Date(s.updatedAt.getTime()),
    };
  }

  /**
   * Filter, sort, and optionally limit the store contents, returning
   * reconstituted Trade entities.
   */
  private queryStore(
    predicate: (s: TradeSnapshot) => boolean,
    comparator: (a: TradeSnapshot, b: TradeSnapshot) => number,
    limit?: number,
  ): Trade[] {
    const snapshots = Array.from(this._store.values())
      .filter(predicate)
      .sort(comparator);

    const limited = limit !== undefined ? snapshots.slice(0, limit) : snapshots;

    return limited.map((s) => Trade.reconstitute(this.cloneSnapshot(s)));
  }
}
