import { Entity } from './Entity';
import { IDomainEvent } from './DomainEvent';

/**
 * Base class for Aggregate Roots.
 *
 * Aggregate roots are the entry point for all mutations within their aggregate.
 * They collect domain events internally; the application layer dispatches them
 * AFTER the aggregate has been successfully persisted.
 *
 * Never dispatch events inside a database transaction — publish only after commit.
 */
export abstract class AggregateRoot<TId> extends Entity<TId> {
  private readonly _domainEvents: IDomainEvent[] = [];

  protected constructor(id: TId, version = 0) {
    super(id, version);
  }

  /** Add a domain event to the pending collection. */
  protected addDomainEvent(event: IDomainEvent): void {
    this._domainEvents.push(event);
  }

  /**
   * Returns all pending events and clears the internal collection.
   * Call this after a successful repository.save() to dispatch events.
   */
  pullDomainEvents(): IDomainEvent[] {
    const events = [...this._domainEvents];
    this._domainEvents.length = 0;
    return events;
  }

  /** Peek at pending events without clearing them (useful for testing). */
  peekDomainEvents(): ReadonlyArray<IDomainEvent> {
    return this._domainEvents;
  }
}
