import {
  IOperationIdempotencyStore,
  OperationIdempotencyRecord,
} from './IOperationIdempotencyStore';

/**
 * In-memory implementation of IOperationIdempotencyStore.
 *
 * Suitable for development and testing. For production, replace with
 * a PostgreSQL-backed implementation using INSERT ... ON CONFLICT.
 */
export class InMemoryOperationIdempotencyStore implements IOperationIdempotencyStore {
  private readonly _store = new Map<string, OperationIdempotencyRecord>();

  private _compositeKey(key: string, operationType: string): string {
    return `${operationType}::${key}`;
  }

  async acquire(
    key: string,
    operationType: string,
    ttlMs: number,
  ): Promise<
    | { acquired: true }
    | { acquired: false; existing: OperationIdempotencyRecord }
  > {
    const ck = this._compositeKey(key, operationType);
    const existing = this._store.get(ck);

    // Expired records are treated as absent.
    // FAILED records allow re-acquire (retry semantics).
    if (existing && existing.expiresAt.getTime() > Date.now() && existing.status !== 'FAILED') {
      return { acquired: false, existing };
    }

    // Acquire the lock.
    const now = new Date();
    this._store.set(ck, {
      key,
      operationType,
      status:       'PROCESSING',
      cachedResult: null,
      createdAt:    now,
      processedAt:  null,
      expiresAt:    new Date(now.getTime() + ttlMs),
    });

    return { acquired: true };
  }

  async complete(key: string, operationType: string, result: string): Promise<void> {
    const ck = this._compositeKey(key, operationType);
    const existing = this._store.get(ck);
    if (!existing) return;

    this._store.set(ck, {
      ...existing,
      status:       'COMPLETED',
      cachedResult: result,
      processedAt:  new Date(),
    });
  }

  async fail(key: string, operationType: string): Promise<void> {
    const ck = this._compositeKey(key, operationType);
    const existing = this._store.get(ck);
    if (!existing) return;

    this._store.set(ck, {
      ...existing,
      status:       'FAILED',
      cachedResult: null,
      processedAt:  new Date(),
    });
  }

  async findByKey(key: string, operationType: string): Promise<OperationIdempotencyRecord | undefined> {
    const ck = this._compositeKey(key, operationType);
    const record = this._store.get(ck);
    if (!record) return undefined;
    if (record.expiresAt.getTime() <= Date.now()) return undefined;
    return record;
  }

  async deleteExpired(): Promise<number> {
    const now = Date.now();
    let deleted = 0;
    for (const [ck, record] of this._store) {
      if (record.expiresAt.getTime() <= now) {
        this._store.delete(ck);
        deleted++;
      }
    }
    return deleted;
  }

  // Test helpers.
  get size(): number { return this._store.size; }
  clear(): void { this._store.clear(); }
}
