/**
 * Minimal base repository interface.
 *
 * Domain-specific repositories extend this with additional query methods.
 * Implementations live in <domain>/infrastructure/persistence/repositories/.
 *
 * TEntity — the aggregate root type
 * TId     — the ID type (e.g. string, TradeId)
 */
export interface IRepository<TEntity, TId> {
  /** Find an entity by its identity. Returns undefined when not found. */
  findById(id: TId): Promise<TEntity | undefined>;

  /**
   * Persist the entity (insert or update).
   * Implementations must increment the entity version on each save
   * and enforce optimistic concurrency.
   */
  save(entity: TEntity): Promise<void>;

  /** Remove the entity from the store. */
  delete(id: TId): Promise<void>;
}
