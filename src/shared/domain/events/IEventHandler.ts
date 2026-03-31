import { IDomainEvent } from '../base/DomainEvent';

/**
 * IEventHandler<TEvent> — contract for a single, focused event subscriber.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. Single responsibility: each handler responds to exactly one event type.
 *   2. Idempotent: re-processing the same event must be safe. Duplicate
 *      delivery is possible in any event-driven system; handlers must not
 *      produce duplicate side effects.
 *   3. No return value: handlers communicate success/failure only via
 *      exceptions. The bus decides whether to propagate or swallow errors.
 *
 * ─── Routing ──────────────────────────────────────────────────────────────────
 *
 *   The bus routes events to handlers by matching event.eventType against
 *   handler.eventType. A handler only receives events of its declared type.
 *
 * ─── Adding a new handler ─────────────────────────────────────────────────────
 *
 *   1. Implement IEventHandler<YourEvent> with the correct eventType string.
 *   2. Register with the bus: bus.register(handler).
 *   3. No changes to the bus, existing handlers, or the event class are needed.
 */
export interface IEventHandler<TEvent extends IDomainEvent = IDomainEvent> {
  /**
   * The eventType string this handler responds to.
   * Must exactly match the `eventType` field on the events it should receive.
   * @example 'application.trade.completion'
   */
  readonly eventType: string;

  /**
   * Process the event.
   *
   * @param event  The event to handle. Guaranteed to be of type TEvent.
   * @throws       Infrastructure errors (DB write failed, sender unreachable).
   *               The bus decides whether to propagate or swallow.
   *               Never throws for expected business outcomes.
   */
  handle(event: TEvent): Promise<void>;
}

/**
 * IEventBus — contract for publishing domain and application events to
 * registered handlers.
 *
 * ─── Phase 1 implementation ───────────────────────────────────────────────────
 *
 *   InProcessEventBus — synchronous, in-process dispatch.
 *   Handlers are called sequentially in registration order.
 *   Best-effort: handler errors are caught and logged; they do not prevent
 *   other handlers from running or the caller from receiving a result.
 *
 * ─── Phase 2 implementations ─────────────────────────────────────────────────
 *
 *   - OutboxEventBus  — publishes to an outbox table in the same DB transaction,
 *                       guaranteeing at-least-once delivery even on process crash.
 *   - KafkaEventBus   — publishes to Kafka topics for cross-service fan-out.
 *   - SnsEventBus     — publishes to AWS SNS for serverless subscribers.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   Implementations SHOULD NOT propagate handler errors to callers when the
 *   events being published are non-critical (e.g. notifications). The originating
 *   operation (trade completion, cancellation) has already been committed; a
 *   notification failure must not retroactively fail the HTTP response.
 *
 *   Infrastructure errors in the bus itself (e.g. cannot connect to Kafka) MAY
 *   propagate — the caller decides whether to retry or degrade gracefully.
 */
export interface IEventBus {
  /**
   * Publish a single event to all registered handlers for its eventType.
   * Resolves when all handlers have completed (or failed with a logged error).
   */
  publish(event: IDomainEvent): Promise<void>;

  /**
   * Publish multiple events in order.
   * Equivalent to calling publish(event) sequentially for each event.
   */
  publishAll(events: IDomainEvent[]): Promise<void>;
}
