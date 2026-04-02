import { jest } from '@jest/globals';
import { OperationIdempotencyGuard }        from './OperationIdempotencyGuard';
import { InMemoryOperationIdempotencyStore } from './InMemoryOperationIdempotencyStore';
import { Result }                           from '../../shared/domain/result/Result';

// ─── Helpers ────────────────────────────────────────────────────────────────

const OP_TYPE = 'test.operation';

function makeGuard(store?: InMemoryOperationIdempotencyStore) {
  const s = store ?? new InMemoryOperationIdempotencyStore();
  return { guard: new OperationIdempotencyGuard(s), store: s };
}

const serialise   = (v: { value: number }) => JSON.stringify(v);
const deserialise = (s: string) => JSON.parse(s) as { value: number };

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('OperationIdempotencyGuard', () => {
  // ─── First execution ──────────────────────────────────────────────────

  describe('first execution', () => {
    it('executes the operation and returns the result', async () => {
      const { guard } = makeGuard();
      let called = 0;

      const result = await guard.execute(
        'key-1', OP_TYPE,
        async () => { called++; return Result.ok({ value: 42 }); },
        serialise, deserialise,
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value).toEqual({ value: 42 });
      expect(called).toBe(1);
    });

    it('stores the result in the idempotency store', async () => {
      const { guard, store } = makeGuard();

      await guard.execute(
        'key-1', OP_TYPE,
        async () => Result.ok({ value: 42 }),
        serialise, deserialise,
      );

      const record = await store.findByKey('key-1', OP_TYPE);
      expect(record).toBeDefined();
      expect(record!.status).toBe('COMPLETED');
      expect(record!.cachedResult).toBe(JSON.stringify({ value: 42 }));
    });
  });

  // ─── Retry after successful commit ────────────────────────────────────

  describe('retry after successful commit', () => {
    it('returns cached result without re-executing the operation', async () => {
      const { guard } = makeGuard();
      let callCount = 0;

      const operation = async () => {
        callCount++;
        return Result.ok({ value: 42 });
      };

      // First call.
      await guard.execute('key-1', OP_TYPE, operation, serialise, deserialise);
      expect(callCount).toBe(1);

      // Retry with same key — operation NOT called again.
      const result = await guard.execute(
        'key-1', OP_TYPE, operation, serialise, deserialise,
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value).toEqual({ value: 42 });
      expect(callCount).toBe(1); // NOT incremented
    });

    it('returns consistent response shape on replay', async () => {
      const { guard } = makeGuard();
      const operation = async () => Result.ok({ value: 99 });

      const first  = await guard.execute('key-1', OP_TYPE, operation, serialise, deserialise);
      const second = await guard.execute('key-1', OP_TYPE, operation, serialise, deserialise);

      expect(first.value).toEqual(second.value);
    });
  });

  // ─── Retry during in-flight (network timeout simulation) ─────────────

  describe('retry during in-flight (concurrent duplicate)', () => {
    it('rejects second request while first is still processing', async () => {
      const store = new InMemoryOperationIdempotencyStore();
      const guard = new OperationIdempotencyGuard(store);

      // Simulate a long-running operation.
      let resolveFirst: () => void;
      const firstPromise = new Promise<void>((resolve) => { resolveFirst = resolve; });

      const longOperation = async () => {
        await firstPromise; // blocks until we resolve
        return Result.ok({ value: 1 });
      };

      // Start first request (will block).
      const firstExec = guard.execute(
        'key-concurrent', OP_TYPE, longOperation, serialise, deserialise,
      );

      // Small delay to ensure acquire() has been called.
      await new Promise((r) => setTimeout(r, 5));

      // Second request with same key — should be rejected (409).
      const secondResult = await guard.execute(
        'key-concurrent', OP_TYPE,
        async () => Result.ok({ value: 2 }),
        serialise, deserialise,
      );

      expect(secondResult.isFailure).toBe(true);
      expect((secondResult.error as any).code).toBe('CONFLICT');

      // Unblock first request.
      resolveFirst!();
      const firstResult = await firstExec;
      expect(firstResult.isSuccess).toBe(true);
    });
  });

  // ─── Retry after failed attempt ───────────────────────────────────────

  describe('retry after failed attempt', () => {
    it('allows retry when previous attempt failed', async () => {
      const { guard } = makeGuard();
      let attempt = 0;

      const flakyOperation = async (): Promise<Result<{ value: number }>> => {
        attempt++;
        if (attempt === 1) {
          return Result.fail(new Error('transient failure'));
        }
        return Result.ok({ value: 100 });
      };

      // First attempt fails.
      const first = await guard.execute(
        'key-retry', OP_TYPE, flakyOperation, serialise, deserialise,
      );
      expect(first.isFailure).toBe(true);

      // Retry with same key — should succeed.
      const second = await guard.execute(
        'key-retry', OP_TYPE, flakyOperation, serialise, deserialise,
      );
      expect(second.isSuccess).toBe(true);
      expect(second.value).toEqual({ value: 100 });
    });
  });

  // ─── Infrastructure error during operation ────────────────────────────

  describe('infrastructure error', () => {
    it('marks as FAILED when operation throws, allowing retry', async () => {
      const { guard, store } = makeGuard();

      // First attempt throws.
      await expect(
        guard.execute(
          'key-throw', OP_TYPE,
          async () => { throw new Error('DB down'); },
          serialise, deserialise,
        ),
      ).rejects.toThrow('DB down');

      // Record should be FAILED.
      const record = await store.findByKey('key-throw', OP_TYPE);
      expect(record!.status).toBe('FAILED');

      // Retry should work.
      const result = await guard.execute(
        'key-throw', OP_TYPE,
        async () => Result.ok({ value: 777 }),
        serialise, deserialise,
      );
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Different keys are independent ───────────────────────────────────

  describe('key isolation', () => {
    it('different keys execute independently', async () => {
      const { guard } = makeGuard();

      const r1 = await guard.execute(
        'key-a', OP_TYPE, async () => Result.ok({ value: 1 }),
        serialise, deserialise,
      );
      const r2 = await guard.execute(
        'key-b', OP_TYPE, async () => Result.ok({ value: 2 }),
        serialise, deserialise,
      );

      expect(r1.value).toEqual({ value: 1 });
      expect(r2.value).toEqual({ value: 2 });
    });
  });

  // ─── Different operation types are independent ────────────────────────

  describe('operation type isolation', () => {
    it('same key with different operation types are independent', async () => {
      const { guard } = makeGuard();

      const r1 = await guard.execute(
        'same-key', 'op-type-a', async () => Result.ok({ value: 10 }),
        serialise, deserialise,
      );
      const r2 = await guard.execute(
        'same-key', 'op-type-b', async () => Result.ok({ value: 20 }),
        serialise, deserialise,
      );

      expect(r1.value).toEqual({ value: 10 });
      expect(r2.value).toEqual({ value: 20 });
    });
  });
});
