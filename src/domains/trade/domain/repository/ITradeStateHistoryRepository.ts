import { TradeId } from '../value-objects/TradeId.vo';
import { TradeStateHistoryEntry } from './TradeStateHistoryEntry';

/**
 * Repository interface for the Trade state history audit log.
 *
 * Manages an append-only record of every state transition a trade has
 * passed through. This is separate from `ITradeRepository` because:
 *
 *   1. The history table is write-once — no updates or deletes ever.
 *   2. Reading history is never required by the Trade aggregate itself
 *      (the aggregate only cares about current state).
 *   3. The history may eventually be written to a separate store
 *      (e.g. a time-series DB or an event store) without touching Trade persistence.
 *
 * ─── Write pattern ────────────────────────────────────────────────────────────
 *
 *   Called by the application service immediately after `ITradeRepository.save()`,
 *   within the same database transaction when using the Knex implementation:
 *
 *   @example
 *   // In a Trade application service:
 *   trade.cancel(reason, correlationId);
 *
 *   await this._tradeRepo.save(trade);
 *   await this._historyRepo.append({
 *     id:              uuidv4(),
 *     tradeId:         trade.id.value,
 *     fromState:       previousState,     // captured before calling cancel()
 *     toState:         trade.state,
 *     transitionedAt:  new Date(),
 *     correlationId:   correlationId,
 *     triggeredBy:     currentUserId,
 *     reason:          reason,
 *   });
 *
 *   const events = trade.pullDomainEvents();
 *   await this._eventBus.publishAll(events);
 *
 * ─── Read pattern ─────────────────────────────────────────────────────────────
 *
 *   Used by admin tooling, dispute resolution, and analytics queries.
 *   Never read by the Trade aggregate or core use cases.
 */
export interface ITradeStateHistoryRepository {
  /**
   * Append a single state transition entry to the history log.
   *
   * Implementations must treat this as an insert-only operation.
   * Duplicate `id` values must cause a constraint violation — never silently
   * overwrite an existing entry.
   *
   * @throws DatabaseException when the underlying store fails.
   */
  append(entry: TradeStateHistoryEntry): Promise<void>;

  /**
   * Retrieve the full state history for a trade, ordered by `transitionedAt`
   * ascending (oldest transition first).
   *
   * Returns an empty array when no history exists for the given trade.
   *
   * @example
   * const history = await historyRepo.findByTradeId(TradeId.from('some-uuid'));
   * // history[0].toState === TradeState.PENDING  (creation)
   * // history[1].toState === TradeState.IN_PAYMENT
   * // ...
   */
  findByTradeId(tradeId: TradeId): Promise<TradeStateHistoryEntry[]>;

  /**
   * Return the most recent history entry for a trade.
   * Equivalent to `findByTradeId(...).at(-1)` but avoids loading the full log.
   *
   * Returns `undefined` when no history exists.
   *
   * @example
   * const latest = await historyRepo.latestForTrade(tradeId);
   * console.log(latest?.toState); // e.g. 'IN_ESCROW'
   */
  latestForTrade(tradeId: TradeId): Promise<TradeStateHistoryEntry | undefined>;

  /**
   * Count the number of times a trade has entered a specific state.
   *
   * Primary use case: enforce payment retry limits.
   *
   * @example
   * const attempts = await historyRepo.countTransitionsToState(
   *   tradeId,
   *   TradeState.IN_PAYMENT,
   * );
   * if (attempts >= MAX_PAYMENT_ATTEMPTS) {
   *   trade.cancel('retry limit exceeded', correlationId);
   * }
   */
  countTransitionsToState(tradeId: TradeId, toState: string): Promise<number>;
}
