import { v4 as uuidv4 } from 'uuid';

/**
 * Base interface for all domain events.
 *
 * Events are immutable facts — they describe something that has already happened.
 * Naming convention: <BoundedContext>.<Entity>.<PastTenseVerb>
 * e.g. "trade.trade.completed", "wallet.balance.debited"
 */
export interface IDomainEvent {
  /** Unique identifier for this specific event occurrence. */
  readonly eventId: string;

  /** Dot-namespaced event type. e.g. "trade.trade.completed" */
  readonly eventType: string;

  /** When this event occurred. */
  readonly occurredAt: Date;

  /**
   * Links this event to the originating request or saga.
   * Required for cross-domain tracing.
   */
  readonly correlationId: string;

  /** ID of the aggregate that raised this event. */
  readonly aggregateId: string;
}

/**
 * Abstract base class providing default field population.
 * Domain events should extend this and add their own payload fields.
 */
export abstract class BaseDomainEvent implements IDomainEvent {
  readonly eventId: string;
  readonly occurredAt: Date;
  readonly correlationId: string;
  readonly aggregateId: string;
  abstract readonly eventType: string;

  protected constructor(aggregateId: string, correlationId?: string) {
    this.eventId = uuidv4();
    this.occurredAt = new Date();
    this.aggregateId = aggregateId;
    this.correlationId = correlationId ?? uuidv4();
  }
}
