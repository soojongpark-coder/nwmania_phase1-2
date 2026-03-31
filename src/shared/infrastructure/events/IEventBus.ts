import { IDomainEvent } from '../../domain/base/DomainEvent';

/**
 * Contract for the event bus.
 *
 * The concrete implementation (in-process, Kafka, RabbitMQ, etc.) lives in
 * src/infrastructure/messaging/ and is injected at startup.
 *
 * Publishing is called by the application layer AFTER a successful repository.save().
 * Handlers must be idempotent — the same event may be delivered more than once.
 */
export interface IEventBus {
  /**
   * Publish a single event. Returns after the event has been handed to the bus.
   * Does NOT guarantee delivery — use the outbox pattern for that.
   */
  publish(event: IDomainEvent): Promise<void>;

  /** Convenience: publish multiple events in one call. */
  publishAll(events: IDomainEvent[]): Promise<void>;

  /**
   * Register a handler for a specific event type.
   * The `eventType` must match `IDomainEvent.eventType` exactly.
   */
  subscribe<T extends IDomainEvent>(
    eventType: string,
    handler: IEventHandler<T>,
  ): void;
}

/**
 * Contract for all event handlers (subscribers).
 *
 * T — the concrete domain event type this handler processes.
 *
 * Handlers must be idempotent. Check for prior processing using an
 * outbox / processed-event log before applying any state change.
 */
export interface IEventHandler<T extends IDomainEvent> {
  handle(event: T): Promise<void>;
}
