import { Trade } from '../entities/Trade.entity';
import { TradeId } from '../value-objects/TradeId.vo';
import { TradeState } from '../enums/TradeState.enum';

/**
 * Repository interface for the Trade aggregate.
 *
 * Lives in the **domain layer** — it is an abstract contract, not an
 * implementation. The concrete implementations (Knex-backed, in-memory fake)
 * live in `<domain>/infrastructure/persistence/repositories/` and are
 * injected at startup via the DI container.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   - Load a Trade aggregate by identity for use-case processing.
 *   - Persist a Trade aggregate after domain methods have been called on it.
 *   - Support common query patterns needed by the Trade application layer.
 *
 * ─── What this interface does NOT do ─────────────────────────────────────────
 *
 *   - Does not expose raw SQL, query builders, or ORM types.
 *   - Does not handle domain event dispatching (that is the application layer's job).
 *   - Does not read or write TradeStateHistory (see ITradeStateHistoryRepository).
 *   - Does not cross domain boundaries (no Wallet or Payment queries).
 *
 * ─── Optimistic concurrency ───────────────────────────────────────────────────
 *
 *   `save()` implementations MUST enforce optimistic locking using the
 *   aggregate's `version` field. If the row has been modified by another
 *   request since the aggregate was loaded, the implementation must throw
 *   `ConcurrencyConflictException` so the application layer can retry.
 *
 * @example
 * // In an application service:
 * const trade = await this._tradeRepo.findById(tradeId);
 * if (!trade) throw new NotFoundException('Trade', tradeId.value);
 *
 * trade.enterEscrow(correlationId);
 * await this._tradeRepo.save(trade);
 *
 * const events = trade.pullDomainEvents();
 * await this._eventBus.publishAll(events);
 */
export interface ITradeRepository {
  // ─── Reads ──────────────────────────────────────────────────────────────────

  /**
   * Load a Trade aggregate by its identity.
   *
   * Returns `undefined` when no trade exists with the given ID.
   * The application layer is responsible for throwing `NotFoundException`
   * when the result is `undefined`.
   *
   * @example
   * const trade = await repo.findById(TradeId.from('some-uuid'));
   * if (!trade) throw new NotFoundException('Trade', id.value);
   */
  findById(id: TradeId): Promise<Trade | undefined>;

  /**
   * Load all trades where the given user is the buyer.
   * Returns an empty array when no trades are found.
   *
   * Results are ordered by `createdAt` descending (most recent first).
   *
   * @example
   * const trades = await repo.findByBuyerId('usr_abc');
   */
  findByBuyerId(buyerId: string): Promise<Trade[]>;

  /**
   * Load all trades where the given user is the seller.
   * Returns an empty array when no trades are found.
   *
   * Results are ordered by `createdAt` descending (most recent first).
   */
  findBySellerId(sellerId: string): Promise<Trade[]>;

  /**
   * Load all active (non-terminal) trades for a given user,
   * regardless of whether they are the buyer or seller.
   *
   * Useful for preventing a user from opening too many concurrent trades
   * before checking any application-level limits.
   *
   * @example
   * const active = await repo.findActiveByUserId('usr_abc');
   * if (active.length >= MAX_CONCURRENT_TRADES) { throw ... }
   */
  findActiveByUserId(userId: string): Promise<Trade[]>;

  /**
   * Load all trades currently in a given state.
   * Primarily used by background jobs (e.g. expiring stale IN_PAYMENT trades).
   *
   * @param state  - The target state to filter by.
   * @param limit  - Maximum number of records to return. Defaults to 100.
   */
  findByState(state: TradeState, limit?: number): Promise<Trade[]>;

  /**
   * Check whether a trade exists without loading the full aggregate.
   * More efficient than `findById` when you only need a presence check.
   */
  existsById(id: TradeId): Promise<boolean>;

  // ─── Writes ─────────────────────────────────────────────────────────────────

  /**
   * Persist a Trade aggregate — handles both INSERT (new) and UPDATE (existing).
   *
   * Implementations MUST:
   *   1. Detect insert vs update by checking `trade.version === 0`.
   *   2. For updates, include `AND version = :currentVersion` in the WHERE clause.
   *   3. Increment the stored version on every successful save.
   *   4. Throw `ConcurrencyConflictException` when the version check fails.
   *
   * The application layer calls this method BEFORE dispatching domain events.
   * If save throws, no events are dispatched.
   *
   * @throws ConcurrencyConflictException when a concurrent write is detected.
   * @throws DatabaseException when the underlying store fails.
   *
   * @example
   * trade.initiatePayment(correlationId);
   * await repo.save(trade);                        // persist state change
   * await eventBus.publishAll(trade.pullDomainEvents()); // then dispatch events
   */
  save(trade: Trade): Promise<void>;
}
