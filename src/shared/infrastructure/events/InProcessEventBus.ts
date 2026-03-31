import { IDomainEvent } from '../../domain/base/DomainEvent';
import { IEventBus, IEventHandler } from '../../domain/events/IEventHandler';

/**
 * InProcessEventBus — synchronous, in-process implementation of IEventBus.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 event bus. Handlers are invoked synchronously within the same
 *   Node.js async execution context as the caller. No message broker, no
 *   queue, no network hop. Suitable for development and testing.
 *
 * ─── Routing ──────────────────────────────────────────────────────────────────
 *
 *   Handlers are registered per `eventType`. When an event is published,
 *   all handlers registered for that eventType are called in registration
 *   order. Events with no registered handlers are silently ignored.
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   Handler errors are caught per-handler and do NOT propagate to the caller.
 *   This is intentional: notification and analytics handlers are non-critical.
 *   A failed notification must never cause the originating trade operation
 *   (already committed to DB) to return 500.
 *
 *   On failure the error is reported via the `onHandlerError` callback supplied
 *   at construction time. The default callback writes to console.error.
 *   Phase 2: replace with a structured logger (Pino) and an alerting hook.
 *
 * ─── Ordering guarantee ───────────────────────────────────────────────────────
 *
 *   publishAll() dispatches events one at a time in array order.
 *   Within a single event, handlers are called in registration order.
 *   This makes behaviour deterministic and easy to assert in tests.
 *
 * ─── Thread safety ────────────────────────────────────────────────────────────
 *
 *   Node.js is single-threaded. Multiple concurrent publish() calls may
 *   interleave at await boundaries but the handler map is only mutated
 *   synchronously in register().
 *
 * ─── Phase 2 replacement ──────────────────────────────────────────────────────
 *
 *   Replace with OutboxEventBus or KafkaEventBus. Handlers registered via
 *   register() continue to work unchanged — only the bus implementation swaps.
 */
export class InProcessEventBus implements IEventBus {
  /** eventType → registered handlers. */
  private readonly _handlers = new Map<string, IEventHandler[]>();

  /** Called when a handler throws. Defaults to console.error. */
  private readonly _onHandlerError: (err: unknown, eventType: string, handlerIndex: number) => void;

  constructor(
    onHandlerError?: (err: unknown, eventType: string, handlerIndex: number) => void,
  ) {
    this._onHandlerError = onHandlerError ?? ((err, eventType, idx) => {
      console.error(
        `[InProcessEventBus] Handler #${idx} for "${eventType}" threw:`,
        err,
      );
    });
  }

  /**
   * Register a handler for its declared eventType.
   *
   * Multiple handlers may be registered for the same eventType — they will all
   * be called in registration order when an event of that type is published.
   *
   * @param handler  The handler to register.
   */
  register(handler: IEventHandler): void {
    const existing = this._handlers.get(handler.eventType) ?? [];
    existing.push(handler);
    this._handlers.set(handler.eventType, existing);
  }

  /**
   * Publish a single event to all handlers registered for its eventType.
   *
   * Handler errors are caught and reported via `onHandlerError`; they do NOT
   * propagate to the caller. All handlers are always attempted even if one fails.
   */
  async publish(event: IDomainEvent): Promise<void> {
    const handlers = this._handlers.get(event.eventType) ?? [];

    for (let i = 0; i < handlers.length; i++) {
      try {
        await handlers[i].handle(event);
      } catch (err) {
        this._onHandlerError(err, event.eventType, i);
      }
    }
  }

  /**
   * Publish multiple events in order.
   * Events are published sequentially — not in parallel — to preserve ordering.
   */
  async publishAll(events: IDomainEvent[]): Promise<void> {
    for (const event of events) {
      await this.publish(event);
    }
  }

  /**
   * Total number of registered handlers across all event types.
   * Useful for startup health checks and test assertions.
   */
  get handlerCount(): number {
    let total = 0;
    for (const handlers of this._handlers.values()) {
      total += handlers.length;
    }
    return total;
  }

  /**
   * Check whether any handlers are registered for a given eventType.
   */
  isRegistered(eventType: string): boolean {
    return (this._handlers.get(eventType)?.length ?? 0) > 0;
  }
}
