import { jest } from '@jest/globals';
import { InProcessEventBus }   from './InProcessEventBus';
import { IEventHandler }       from '../../domain/events/IEventHandler';
import { IDomainEvent }        from '../../domain/base/DomainEvent';
import { BaseDomainEvent }     from '../../domain/base/DomainEvent';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

class FooEvent extends BaseDomainEvent {
  readonly eventType = 'test.foo';
  readonly value: number;
  constructor(value: number) {
    super('aggregate-1', 'corr-1');
    this.value = value;
  }
}

class BarEvent extends BaseDomainEvent {
  readonly eventType = 'test.bar';
  constructor() { super('aggregate-2', 'corr-2'); }
}

function makeFooHandler(calls: IDomainEvent[]): IEventHandler<FooEvent> {
  return {
    eventType: 'test.foo',
    async handle(event: FooEvent) {
      calls.push(event);
    },
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('InProcessEventBus', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // register / handlerCount / isRegistered
  // ═══════════════════════════════════════════════════════════════════════════

  describe('register()', () => {
    it('increments handlerCount for each registered handler', () => {
      const bus = new InProcessEventBus();
      expect(bus.handlerCount).toBe(0);

      bus.register(makeFooHandler([]));
      expect(bus.handlerCount).toBe(1);

      bus.register(makeFooHandler([]));
      expect(bus.handlerCount).toBe(2);
    });

    it('isRegistered() returns false before registration', () => {
      const bus = new InProcessEventBus();
      expect(bus.isRegistered('test.foo')).toBe(false);
    });

    it('isRegistered() returns true after registration', () => {
      const bus = new InProcessEventBus();
      bus.register(makeFooHandler([]));
      expect(bus.isRegistered('test.foo')).toBe(true);
    });

    it('allows multiple handlers for the same eventType', () => {
      const bus = new InProcessEventBus();
      bus.register(makeFooHandler([]));
      bus.register(makeFooHandler([]));
      expect(bus.handlerCount).toBe(2);
      expect(bus.isRegistered('test.foo')).toBe(true);
    });

    it('handlers for different event types are counted separately', () => {
      const bus = new InProcessEventBus();
      bus.register(makeFooHandler([]));
      bus.register({ eventType: 'test.bar', handle: async () => {} });
      expect(bus.handlerCount).toBe(2);
      expect(bus.isRegistered('test.bar')).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // publish() — basic dispatch
  // ═══════════════════════════════════════════════════════════════════════════

  describe('publish() — basic dispatch', () => {
    it('calls a registered handler with the published event', async () => {
      const bus   = new InProcessEventBus();
      const calls: IDomainEvent[] = [];
      bus.register(makeFooHandler(calls));

      const event = new FooEvent(42);
      await bus.publish(event);

      expect(calls).toHaveLength(1);
      expect(calls[0]).toBe(event);
    });

    it('calls all handlers registered for the same eventType', async () => {
      const bus = new InProcessEventBus();
      const calls1: IDomainEvent[] = [];
      const calls2: IDomainEvent[] = [];
      bus.register(makeFooHandler(calls1));
      bus.register(makeFooHandler(calls2));

      const event = new FooEvent(1);
      await bus.publish(event);

      expect(calls1).toHaveLength(1);
      expect(calls2).toHaveLength(1);
    });

    it('calls handlers in registration order', async () => {
      const bus   = new InProcessEventBus();
      const order: number[] = [];

      bus.register({ eventType: 'test.foo', async handle() { order.push(1); } });
      bus.register({ eventType: 'test.foo', async handle() { order.push(2); } });
      bus.register({ eventType: 'test.foo', async handle() { order.push(3); } });

      await bus.publish(new FooEvent(0));

      expect(order).toEqual([1, 2, 3]);
    });

    it('does not call handlers for a different eventType', async () => {
      const bus  = new InProcessEventBus();
      const barCalls: IDomainEvent[] = [];
      bus.register({ eventType: 'test.bar', async handle(e) { barCalls.push(e); } });

      await bus.publish(new FooEvent(0));

      expect(barCalls).toHaveLength(0);
    });

    it('silently ignores events with no registered handlers', async () => {
      const bus = new InProcessEventBus();
      await expect(bus.publish(new FooEvent(0))).resolves.toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // publish() — error isolation
  // ═══════════════════════════════════════════════════════════════════════════

  describe('publish() — error isolation', () => {
    it('does not propagate a handler error to the caller', async () => {
      const bus = new InProcessEventBus(() => { /* swallow */ });
      bus.register({
        eventType: 'test.foo',
        async handle() { throw new Error('handler failed'); },
      });

      await expect(bus.publish(new FooEvent(0))).resolves.toBeUndefined();
    });

    it('calls the onHandlerError callback with the error', async () => {
      const errors: unknown[] = [];
      const bus = new InProcessEventBus((err) => errors.push(err));

      bus.register({
        eventType: 'test.foo',
        async handle() { throw new Error('boom'); },
      });

      await bus.publish(new FooEvent(0));

      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(Error);
      expect((errors[0] as Error).message).toBe('boom');
    });

    it('calls the onHandlerError callback with correct eventType and index', async () => {
      const captured: Array<{ eventType: string; idx: number }> = [];
      const bus = new InProcessEventBus((_, et, idx) => captured.push({ eventType: et, idx }));

      bus.register({
        eventType: 'test.foo',
        async handle() { throw new Error('first handler'); },
      });

      await bus.publish(new FooEvent(0));

      expect(captured).toEqual([{ eventType: 'test.foo', idx: 0 }]);
    });

    it('continues to call subsequent handlers after one fails', async () => {
      const bus   = new InProcessEventBus(() => { /* swallow */ });
      const calls: number[] = [];

      bus.register({ eventType: 'test.foo', async handle() { throw new Error('fail'); } });
      bus.register({ eventType: 'test.foo', async handle() { calls.push(2); } });
      bus.register({ eventType: 'test.foo', async handle() { calls.push(3); } });

      await bus.publish(new FooEvent(0));

      expect(calls).toEqual([2, 3]);
    });

    it('uses console.error as the default onHandlerError callback', async () => {
      const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const bus = new InProcessEventBus(); // no custom callback
      bus.register({ eventType: 'test.foo', async handle() { throw new Error('default cb'); } });

      await bus.publish(new FooEvent(0));

      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // publishAll()
  // ═══════════════════════════════════════════════════════════════════════════

  describe('publishAll()', () => {
    it('dispatches each event in order', async () => {
      const bus    = new InProcessEventBus();
      const values: number[] = [];

      bus.register({
        eventType: 'test.foo',
        async handle(e) { values.push((e as FooEvent).value); },
      });

      await bus.publishAll([new FooEvent(1), new FooEvent(2), new FooEvent(3)]);

      expect(values).toEqual([1, 2, 3]);
    });

    it('dispatches events of different types to their respective handlers', async () => {
      const bus     = new InProcessEventBus();
      const fooCalls: IDomainEvent[] = [];
      const barCalls: IDomainEvent[] = [];

      bus.register({ eventType: 'test.foo', async handle(e) { fooCalls.push(e); } });
      bus.register({ eventType: 'test.bar', async handle(e) { barCalls.push(e); } });

      const foo = new FooEvent(0);
      const bar = new BarEvent();
      await bus.publishAll([foo, bar]);

      expect(fooCalls).toEqual([foo]);
      expect(barCalls).toEqual([bar]);
    });

    it('resolves immediately for an empty array', async () => {
      const bus = new InProcessEventBus();
      await expect(bus.publishAll([])).resolves.toBeUndefined();
    });

    it('error in one event does not prevent subsequent events from being processed', async () => {
      const bus    = new InProcessEventBus(() => { /* swallow */ });
      const values: number[] = [];

      bus.register({ eventType: 'test.foo', async handle(e) { throw new Error('fail'); } });
      bus.register({ eventType: 'test.bar', async handle()  { values.push(99); } });

      await bus.publishAll([new FooEvent(0), new BarEvent()]);

      expect(values).toEqual([99]);
    });
  });
});
