import { Result }                      from '../../shared/domain/result/Result';
import { ConflictException }           from '../../shared/domain/exceptions/ApplicationException';
import { IOperationIdempotencyStore }  from './IOperationIdempotencyStore';

/** Default TTL: 24 hours. */
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1_000;

/**
 * OperationIdempotencyGuard — generic guard that wraps any async operation
 * with idempotency protection.
 *
 * ─── Protocol ─────────────────────────────────────────────────────────────────
 *
 *   1. Acquire lock on (key, operationType).
 *      - Already PROCESSING → return 409 CONFLICT (in-flight duplicate)
 *      - Already COMPLETED  → return cached result (idempotent replay)
 *      - Already FAILED     → allow retry (re-acquire)
 *      - Not found          → lock acquired, proceed
 *
 *   2. Execute the operation.
 *
 *   3a. Success → complete(key, serialised result)
 *   3b. Failure → fail(key) — allows retry
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   const guard = new OperationIdempotencyGuard(store);
 *
 *   const result = await guard.execute(
 *     paymentRequestId,         // idempotency key
 *     'payment.process',        // operation type
 *     async () => {             // the actual operation
 *       // ... process payment ...
 *       return Result.ok(responseDto);
 *     },
 *     (dto) => JSON.stringify(dto),  // serialiser
 *     (json) => JSON.parse(json),    // deserialiser
 *   );
 */
export class OperationIdempotencyGuard {
  constructor(
    private readonly _store: IOperationIdempotencyStore,
    private readonly _ttlMs: number = DEFAULT_TTL_MS,
  ) {}

  /**
   * Execute an operation with idempotency protection.
   *
   * @param key            Idempotency key (unique per operation instance)
   * @param operationType  Operation name (e.g. 'payment.process')
   * @param operation      The actual async operation to execute
   * @param serialise      Convert the success result to a string for caching
   * @param deserialise    Convert the cached string back to the result type
   */
  async execute<T>(
    key:           string,
    operationType: string,
    operation:     () => Promise<Result<T>>,
    serialise:     (value: T) => string,
    deserialise:   (cached: string) => T,
  ): Promise<Result<T>> {
    // ─── 1. Acquire lock ────────────────────────────────────────────────

    const acquireResult = await this._store.acquire(key, operationType, this._ttlMs);

    if (!acquireResult.acquired) {
      const existing = acquireResult.existing;

      switch (existing.status) {
        case 'PROCESSING':
          // Another request is already executing this operation.
          return Result.fail(new ConflictException(
            'IdempotencyKey',
            `Operation "${operationType}" with key "${key}" is already in progress. Retry later.`,
          ));

        case 'COMPLETED':
          // Replay cached result.
          if (existing.cachedResult) {
            return Result.ok(deserialise(existing.cachedResult));
          }
          // Completed but no cached result — treat as success with no payload.
          return Result.ok(undefined as unknown as T);

        case 'FAILED':
          // Store treats FAILED as re-acquirable — this branch should not be reached.
          // If it is, it means a store implementation bug. Fall through to execute.
          break;
      }
    }

    // ─── 2. Execute operation ───────────────────────────────────────────

    try {
      const result = await operation();

      if (result.isSuccess) {
        // ─── 3a. Success → cache result ─────────────────────────────────
        await this._store.complete(key, operationType, serialise(result.value));
      } else {
        // ─── 3b. Business failure → mark failed (allow retry) ───────────
        await this._store.fail(key, operationType);
      }

      return result;
    } catch (err) {
      // ─── 3c. Infrastructure failure → mark failed (allow retry) ───────
      await this._store.fail(key, operationType);
      throw err;
    }
  }
}
