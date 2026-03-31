import { TradeId } from '../../domain/value-objects/TradeId.vo';
import { TradeStateHistoryEntry } from '../../domain/repository/TradeStateHistoryEntry';
import { ITradeStateHistoryRepository } from '../../domain/repository/ITradeStateHistoryRepository';

/**
 * In-memory implementation of ITradeStateHistoryRepository.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Test double for application service tests that exercise flows which
 *   append state history (e.g. confirming delivery, retrying payment).
 *
 *   Provides inspection helpers (`findByTradeId`, `size`) so tests can assert
 *   on what was written without needing a real database.
 *
 * ─── Immutability contract ────────────────────────────────────────────────────
 *
 *   `append()` rejects duplicate IDs (same as a real DB UNIQUE constraint).
 *   Entries are stored as frozen objects — they cannot be mutated after insertion.
 *
 * @example
 * // In a test:
 * const historyRepo = new InMemoryTradeStateHistoryRepository();
 *
 * await historyRepo.append({
 *   id:             'evt-001',
 *   tradeId:        trade.id.value,
 *   fromState:      null,
 *   toState:        TradeState.PENDING,
 *   transitionedAt: new Date(),
 *   correlationId:  'corr-001',
 *   triggeredBy:    'system',
 * });
 *
 * const history = await historyRepo.findByTradeId(trade.id);
 * expect(history).toHaveLength(1);
 */
export class InMemoryTradeStateHistoryRepository
  implements ITradeStateHistoryRepository
{
  /**
   * Internal store: insertion-ordered list of entries.
   * Exposed as readonly for test inspection only.
   */
  readonly _entries: TradeStateHistoryEntry[] = [];

  // ─── Writes ────────────────────────────────────────────────────────────────

  /**
   * Append a new state history entry.
   *
   * @throws Error when an entry with the same `id` already exists,
   *   matching the behaviour of a real UNIQUE constraint.
   */
  async append(entry: TradeStateHistoryEntry): Promise<void> {
    const duplicate = this._entries.some((e) => e.id === entry.id);
    if (duplicate) {
      throw new Error(
        `InMemoryTradeStateHistoryRepository: duplicate entry id "${entry.id}"`,
      );
    }
    // Freeze to enforce the immutability contract.
    this._entries.push(Object.freeze({ ...entry }));
  }

  // ─── Reads ─────────────────────────────────────────────────────────────────

  async findByTradeId(tradeId: TradeId): Promise<TradeStateHistoryEntry[]> {
    return this._entries
      .filter((e) => e.tradeId === tradeId.value)
      .sort(
        (a, b) => a.transitionedAt.getTime() - b.transitionedAt.getTime(),
      );
  }

  async latestForTrade(
    tradeId: TradeId,
  ): Promise<TradeStateHistoryEntry | undefined> {
    const entries = this._entries
      .filter((e) => e.tradeId === tradeId.value)
      .sort(
        (a, b) => b.transitionedAt.getTime() - a.transitionedAt.getTime(),
      );
    return entries[0];
  }

  async countTransitionsToState(
    tradeId: TradeId,
    toState: string,
  ): Promise<number> {
    return this._entries.filter(
      (e) => e.tradeId === tradeId.value && e.toState === toState,
    ).length;
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  /** Total number of entries across all trades. */
  get size(): number {
    return this._entries.length;
  }

  /** Remove all entries. Call in beforeEach for test isolation. */
  clear(): void {
    this._entries.length = 0;
  }
}
