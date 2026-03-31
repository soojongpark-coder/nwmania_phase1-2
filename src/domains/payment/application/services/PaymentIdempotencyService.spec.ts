/**
 * PaymentIdempotencyService + InMemoryPaymentIdempotencyRepository — unit tests.
 *
 * Covers:
 *   1. IdempotencyKey value object — construction, validation.
 *   2. InMemoryPaymentIdempotencyRepository — save, findByKey (TTL), deleteExpired.
 *   3. PaymentIdempotencyService.check() — all four result types.
 *   4. PaymentIdempotencyService.beginProcessing() — fresh, failed, live guards.
 *   5. PaymentIdempotencyService.complete() — happy path, programming-error guard.
 *   6. PaymentIdempotencyService.fail() — happy path, programming-error guard.
 *   7. Full lifecycle flows — end-to-end protocol sequences.
 *   8. Custom TTL — records expire according to configured TTL.
 */

import { v4 as uuidv4 } from 'uuid';
import { IdempotencyKey } from '../../domain/value-objects/IdempotencyKey.vo';
import { IdempotencyRecord } from '../../domain/idempotency/IdempotencyRecord';
import { InMemoryPaymentIdempotencyRepository } from '../../infrastructure/persistence/InMemoryPaymentIdempotencyRepository';
import { PaymentIdempotencyService } from './PaymentIdempotencyService';
import { DuplicatePaymentRequestException } from '../exceptions/PaymentApplicationExceptions';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeKey(value?: string): IdempotencyKey {
  return IdempotencyKey.from(value ?? uuidv4());
}

/** Build a raw IdempotencyRecord directly (bypasses the service). */
function makeRecord(overrides: Partial<IdempotencyRecord> = {}): IdempotencyRecord {
  const now = new Date();
  return {
    key:           uuidv4(),
    paymentId:     uuidv4(),
    status:        'PROCESSING',
    cachedPayload: null,
    createdAt:     now,
    processedAt:   null,
    expiresAt:     new Date(now.getTime() + 24 * 60 * 60 * 1000), // 24h
    ...overrides,
  };
}

// ─── Test setup ───────────────────────────────────────────────────────────────

let repo: InMemoryPaymentIdempotencyRepository;
let service: PaymentIdempotencyService;

beforeEach(() => {
  repo    = new InMemoryPaymentIdempotencyRepository();
  service = new PaymentIdempotencyService(repo);
});

// ─────────────────────────────────────────────────────────────────────────────
// 1. IdempotencyKey value object
// ─────────────────────────────────────────────────────────────────────────────

describe('IdempotencyKey value object', () => {
  it('should create from a valid string', () => {
    const key = IdempotencyKey.from('abc-123');
    expect(key.value).toBe('abc-123');
  });

  it('should create from a UUID', () => {
    const uuid = uuidv4();
    expect(IdempotencyKey.from(uuid).value).toBe(uuid);
  });

  it('should create from a 255-character string', () => {
    const max = 'a'.repeat(255);
    expect(() => IdempotencyKey.from(max)).not.toThrow();
  });

  it('should throw on empty string', () => {
    expect(() => IdempotencyKey.from('')).toThrow(DomainInvariantException);
  });

  it('should throw on whitespace-only string', () => {
    expect(() => IdempotencyKey.from('   ')).toThrow(DomainInvariantException);
  });

  it('should throw on a string exceeding 255 characters', () => {
    expect(() => IdempotencyKey.from('a'.repeat(256))).toThrow(DomainInvariantException);
  });

  it('should throw on leading whitespace', () => {
    expect(() => IdempotencyKey.from(' key-with-leading-space')).toThrow(DomainInvariantException);
  });

  it('should throw on trailing whitespace', () => {
    expect(() => IdempotencyKey.from('key-with-trailing-space ')).toThrow(DomainInvariantException);
  });

  it('toString() should return the raw value', () => {
    const key = IdempotencyKey.from('my-key');
    expect(key.toString()).toBe('my-key');
    expect(String(key)).toBe('my-key');
  });

  it('two keys with the same value should be equal', () => {
    const a = IdempotencyKey.from('same-key');
    const b = IdempotencyKey.from('same-key');
    expect(a.equals(b)).toBe(true);
  });

  it('two keys with different values should not be equal', () => {
    const a = IdempotencyKey.from('key-a');
    const b = IdempotencyKey.from('key-b');
    expect(a.equals(b)).toBe(false);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. InMemoryPaymentIdempotencyRepository
// ─────────────────────────────────────────────────────────────────────────────

describe('InMemoryPaymentIdempotencyRepository', () => {
  describe('save() and findByKey()', () => {
    it('should store and retrieve a record', async () => {
      const record = makeRecord({ key: 'test-key-1' });
      await repo.save(record);

      const found = await repo.findByKey('test-key-1');
      expect(found).toBeDefined();
      expect(found!.key).toBe('test-key-1');
      expect(found!.status).toBe('PROCESSING');
    });

    it('should return undefined for an unknown key', async () => {
      const result = await repo.findByKey('no-such-key');
      expect(result).toBeUndefined();
    });

    it('should overwrite an existing record on repeated save()', async () => {
      const initial = makeRecord({ key: 'overwrite-key', status: 'PROCESSING' });
      await repo.save(initial);

      const updated = { ...initial, status: 'COMPLETED' as const, cachedPayload: '{}', processedAt: new Date() };
      await repo.save(updated);

      const found = await repo.findByKey('overwrite-key');
      expect(found!.status).toBe('COMPLETED');
      expect(found!.cachedPayload).toBe('{}');
    });

    it('should return a deep clone — mutating the returned record does not affect the store', async () => {
      const record = makeRecord({ key: 'clone-key' });
      await repo.save(record);

      const found = await repo.findByKey('clone-key');
      // Mutate the returned Date.
      found!.createdAt.setFullYear(2000);

      const refetched = await repo.findByKey('clone-key');
      expect(refetched!.createdAt.getFullYear()).not.toBe(2000);
    });

    it('should return undefined for an expired record', async () => {
      const expired = makeRecord({
        key:      'expired-key',
        expiresAt: new Date(Date.now() - 1), // 1 ms in the past
      });
      await repo.save(expired);

      const result = await repo.findByKey('expired-key');
      expect(result).toBeUndefined();
    });

    it('should return the record when expiresAt is in the future', async () => {
      const live = makeRecord({
        key:      'live-key',
        expiresAt: new Date(Date.now() + 60_000), // 1 minute in the future
      });
      await repo.save(live);

      const result = await repo.findByKey('live-key');
      expect(result).toBeDefined();
    });
  });

  describe('deleteExpired()', () => {
    it('should delete expired records and return the count', async () => {
      const expired1 = makeRecord({ key: 'exp-1', expiresAt: new Date(Date.now() - 1000) });
      const expired2 = makeRecord({ key: 'exp-2', expiresAt: new Date(Date.now() - 2000) });
      const live     = makeRecord({ key: 'live',  expiresAt: new Date(Date.now() + 60_000) });

      await repo.save(expired1);
      await repo.save(expired2);
      await repo.save(live);

      const deleted = await repo.deleteExpired();

      expect(deleted).toBe(2);
      expect(repo.size).toBe(1); // only 'live' remains
    });

    it('should return 0 when no records have expired', async () => {
      await repo.save(makeRecord({ key: 'future', expiresAt: new Date(Date.now() + 60_000) }));

      const deleted = await repo.deleteExpired();
      expect(deleted).toBe(0);
    });

    it('should return 0 when the store is empty', async () => {
      const deleted = await repo.deleteExpired();
      expect(deleted).toBe(0);
    });

    it('should not affect live records', async () => {
      const live = makeRecord({ key: 'keep-this', expiresAt: new Date(Date.now() + 60_000) });
      await repo.save(live);

      await repo.deleteExpired();

      expect(await repo.findByKey('keep-this')).toBeDefined();
    });
  });

  describe('size and clear()', () => {
    it('size should reflect the number of stored records (including expired)', async () => {
      expect(repo.size).toBe(0);
      await repo.save(makeRecord({ key: 'k1' }));
      await repo.save(makeRecord({ key: 'k2' }));
      expect(repo.size).toBe(2);
    });

    it('clear() should remove all records', async () => {
      await repo.save(makeRecord({ key: 'x' }));
      repo.clear();
      expect(repo.size).toBe(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. PaymentIdempotencyService.check()
// ─────────────────────────────────────────────────────────────────────────────

describe('PaymentIdempotencyService.check()', () => {
  it('should return FRESH for an unknown key', async () => {
    const result = await service.check(makeKey());
    expect(result.type).toBe('FRESH');
  });

  it('should return FRESH for an expired record', async () => {
    const key = makeKey('expired-check-key');
    await repo.save(makeRecord({
      key:       key.value,
      status:    'COMPLETED',
      expiresAt: new Date(Date.now() - 1),
    }));

    const result = await service.check(key);
    expect(result.type).toBe('FRESH');
  });

  it('should return IN_FLIGHT for a PROCESSING record', async () => {
    const paymentId = uuidv4();
    const key = makeKey('in-flight-key');
    await repo.save(makeRecord({ key: key.value, paymentId, status: 'PROCESSING' }));

    const result = await service.check(key);
    expect(result.type).toBe('IN_FLIGHT');
    if (result.type === 'IN_FLIGHT') {
      expect(result.paymentId).toBe(paymentId);
    }
  });

  it('should return COMPLETED with cachedPayload for a COMPLETED record', async () => {
    const paymentId = uuidv4();
    const payload = JSON.stringify({ paymentId, status: 'SUCCEEDED' });
    const key = makeKey('completed-key');

    await repo.save(makeRecord({
      key:           key.value,
      paymentId,
      status:        'COMPLETED',
      cachedPayload: payload,
      processedAt:   new Date(),
    }));

    const result = await service.check(key);
    expect(result.type).toBe('COMPLETED');
    if (result.type === 'COMPLETED') {
      expect(result.paymentId).toBe(paymentId);
      expect(result.cachedPayload).toBe(payload);
    }
  });

  it('should return FAILED for a FAILED record', async () => {
    const paymentId = uuidv4();
    const key = makeKey('failed-key');
    await repo.save(makeRecord({
      key:         key.value,
      paymentId,
      status:      'FAILED',
      processedAt: new Date(),
    }));

    const result = await service.check(key);
    expect(result.type).toBe('FAILED');
    if (result.type === 'FAILED') {
      expect(result.paymentId).toBe(paymentId);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. PaymentIdempotencyService.beginProcessing()
// ─────────────────────────────────────────────────────────────────────────────

describe('PaymentIdempotencyService.beginProcessing()', () => {
  it('should succeed for a fresh key and create a PROCESSING record', async () => {
    const key = makeKey();
    const paymentId = uuidv4();

    const result = await service.beginProcessing(key, paymentId);

    expect(result.isSuccess).toBe(true);
    const record = await repo.findByKey(key.value);
    expect(record).toBeDefined();
    expect(record!.status).toBe('PROCESSING');
    expect(record!.paymentId).toBe(paymentId);
  });

  it('should set processedAt to null and createdAt to now on the new record', async () => {
    const before = Date.now();
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    const after = Date.now();

    const record = await repo.findByKey(key.value);
    expect(record!.processedAt).toBeNull();
    expect(record!.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(record!.createdAt.getTime()).toBeLessThanOrEqual(after);
  });

  it('should set expiresAt = createdAt + TTL (default 24h)', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());

    const record = await repo.findByKey(key.value);
    const expectedExpiry = record!.createdAt.getTime() + 24 * 60 * 60 * 1000;
    // Allow 1 second of clock drift.
    expect(Math.abs(record!.expiresAt.getTime() - expectedExpiry)).toBeLessThan(1000);
  });

  it('should recycle a FAILED key and create a new PROCESSING record with the new paymentId', async () => {
    const key = makeKey();
    const firstPaymentId  = uuidv4();
    const secondPaymentId = uuidv4();

    // First attempt: register and fail.
    await service.beginProcessing(key, firstPaymentId);
    await service.fail(key);

    // Retry with the same key.
    const result = await service.beginProcessing(key, secondPaymentId);

    expect(result.isSuccess).toBe(true);
    const record = await repo.findByKey(key.value);
    expect(record!.status).toBe('PROCESSING');
    expect(record!.paymentId).toBe(secondPaymentId);
  });

  it('should fail with DuplicatePaymentRequestException for an IN_FLIGHT (PROCESSING) key', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4()); // first request claims the key

    const result = await service.beginProcessing(key, uuidv4()); // second request

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(DuplicatePaymentRequestException);
  });

  it('should fail with DuplicatePaymentRequestException for a COMPLETED key', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, '{}');

    const result = await service.beginProcessing(key, uuidv4());

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(DuplicatePaymentRequestException);
    expect((result.error as DuplicatePaymentRequestException).code).toBe('DUPLICATE_PAYMENT_REQUEST');
  });

  it('should succeed for a key whose COMPLETED record has expired', async () => {
    const key = makeKey('expired-completed-key');
    // Inject an expired COMPLETED record directly.
    await repo.save(makeRecord({
      key:           key.value,
      status:        'COMPLETED',
      cachedPayload: '{}',
      expiresAt:     new Date(Date.now() - 1), // already expired
    }));

    const result = await service.beginProcessing(key, uuidv4());
    expect(result.isSuccess).toBe(true);
  });

  it('error message should include the idempotency key', async () => {
    const key = makeKey('readable-key-123');
    await service.beginProcessing(key, uuidv4());

    const result = await service.beginProcessing(key, uuidv4());
    expect(result.error.message).toContain('readable-key-123');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. PaymentIdempotencyService.complete()
// ─────────────────────────────────────────────────────────────────────────────

describe('PaymentIdempotencyService.complete()', () => {
  it('should transition PROCESSING → COMPLETED', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, '{"ok":true}');

    const record = await repo.findByKey(key.value);
    expect(record!.status).toBe('COMPLETED');
  });

  it('should store the cachedPayload', async () => {
    const key = makeKey();
    const payload = JSON.stringify({ paymentId: uuidv4(), amount: 50_000 });
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, payload);

    const record = await repo.findByKey(key.value);
    expect(record!.cachedPayload).toBe(payload);
  });

  it('should set processedAt', async () => {
    const before = Date.now();
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, '{}');
    const after = Date.now();

    const record = await repo.findByKey(key.value);
    expect(record!.processedAt).not.toBeNull();
    expect(record!.processedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(record!.processedAt!.getTime()).toBeLessThanOrEqual(after);
  });

  it('should preserve the original paymentId', async () => {
    const key = makeKey();
    const paymentId = uuidv4();
    await service.beginProcessing(key, paymentId);
    await service.complete(key, '{}');

    const record = await repo.findByKey(key.value);
    expect(record!.paymentId).toBe(paymentId);
  });

  it('should throw when called without a preceding beginProcessing()', async () => {
    const key = makeKey();
    await expect(service.complete(key, '{}')).rejects.toThrow(
      /beginProcessing\(\) was called before complete\(\)/,
    );
  });

  it('should throw when called on a FAILED record', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.fail(key);

    await expect(service.complete(key, '{}')).rejects.toThrow(Error);
  });

  it('should throw when called on an already COMPLETED record', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, '{"first":true}');

    // findByKey still finds the completed record (it's within TTL)
    await expect(service.complete(key, '{"second":true}')).rejects.toThrow(Error);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 6. PaymentIdempotencyService.fail()
// ─────────────────────────────────────────────────────────────────────────────

describe('PaymentIdempotencyService.fail()', () => {
  it('should transition PROCESSING → FAILED', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.fail(key);

    const record = await repo.findByKey(key.value);
    expect(record!.status).toBe('FAILED');
  });

  it('should set processedAt', async () => {
    const before = Date.now();
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.fail(key);
    const after = Date.now();

    const record = await repo.findByKey(key.value);
    expect(record!.processedAt).not.toBeNull();
    expect(record!.processedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(record!.processedAt!.getTime()).toBeLessThanOrEqual(after);
  });

  it('should leave cachedPayload as null', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.fail(key);

    const record = await repo.findByKey(key.value);
    expect(record!.cachedPayload).toBeNull();
  });

  it('should throw when called without a preceding beginProcessing()', async () => {
    const key = makeKey();
    await expect(service.fail(key)).rejects.toThrow(
      /beginProcessing\(\) was called before fail\(\)/,
    );
  });

  it('should throw when called on a COMPLETED record', async () => {
    const key = makeKey();
    await service.beginProcessing(key, uuidv4());
    await service.complete(key, '{}');

    await expect(service.fail(key)).rejects.toThrow(Error);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 7. Full lifecycle flows
// ─────────────────────────────────────────────────────────────────────────────

describe('full lifecycle flows', () => {
  it('FRESH → beginProcessing → complete → check returns COMPLETED', async () => {
    const key = makeKey();
    const paymentId = uuidv4();
    const response = JSON.stringify({ paymentId, status: 'PENDING' });

    // Step 1: key is unknown
    expect((await service.check(key)).type).toBe('FRESH');

    // Step 2: claim the key
    const begin = await service.beginProcessing(key, paymentId);
    expect(begin.isSuccess).toBe(true);

    // Step 3: another concurrent request sees IN_FLIGHT
    expect((await service.check(key)).type).toBe('IN_FLIGHT');

    // Step 4: use case finishes, mark complete
    await service.complete(key, response);

    // Step 5: subsequent requests see COMPLETED and get the cached response
    const replay = await service.check(key);
    expect(replay.type).toBe('COMPLETED');
    if (replay.type === 'COMPLETED') {
      expect(replay.cachedPayload).toBe(response);
      expect(replay.paymentId).toBe(paymentId);
    }
  });

  it('FRESH → beginProcessing → fail → check returns FAILED', async () => {
    const key = makeKey();

    await service.beginProcessing(key, uuidv4());
    await service.fail(key);

    const result = await service.check(key);
    expect(result.type).toBe('FAILED');
  });

  it('FAILED → retry with same key → beginProcessing succeeds → complete', async () => {
    const key = makeKey();
    const firstPaymentId  = uuidv4();
    const secondPaymentId = uuidv4();
    const response = JSON.stringify({ paymentId: secondPaymentId });

    // First attempt fails.
    await service.beginProcessing(key, firstPaymentId);
    await service.fail(key);

    // Retry: same key, new paymentId.
    const retryBegin = await service.beginProcessing(key, secondPaymentId);
    expect(retryBegin.isSuccess).toBe(true);

    await service.complete(key, response);

    const result = await service.check(key);
    expect(result.type).toBe('COMPLETED');
    if (result.type === 'COMPLETED') {
      expect(result.paymentId).toBe(secondPaymentId);
    }
  });

  it('COMPLETED → beginProcessing fails → cached response is still returned by check()', async () => {
    const key = makeKey();
    const response = '{"done":true}';

    await service.beginProcessing(key, uuidv4());
    await service.complete(key, response);

    // Another request tries to create a new payment with the same key.
    const attempt = await service.beginProcessing(key, uuidv4());
    expect(attempt.isFailure).toBe(true);
    expect(attempt.error).toBeInstanceOf(DuplicatePaymentRequestException);

    // The cached response is still intact.
    const replay = await service.check(key);
    expect(replay.type).toBe('COMPLETED');
    if (replay.type === 'COMPLETED') {
      expect(replay.cachedPayload).toBe(response);
    }
  });

  it('sequential requests: second beginProcessing after first saves should fail', async () => {
    // NOTE: The in-memory implementation cannot guarantee atomic check+insert for
    // truly concurrent requests (Promise.all). That guarantee requires a database-level
    // unique constraint (INSERT … ON CONFLICT DO NOTHING) in the Knex implementation.
    //
    // Here we test the SEQUENTIAL case: request 2 arrives AFTER request 1 has
    // already persisted its PROCESSING record — the only case the in-memory impl
    // can deterministically protect against.
    const key = makeKey();

    const r1 = await service.beginProcessing(key, uuidv4()); // first saves PROCESSING
    const r2 = await service.beginProcessing(key, uuidv4()); // second reads IN_FLIGHT

    expect(r1.isSuccess).toBe(true);
    expect(r2.isFailure).toBe(true);
    expect(r2.error).toBeInstanceOf(DuplicatePaymentRequestException);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 8. Custom TTL
// ─────────────────────────────────────────────────────────────────────────────

describe('custom TTL', () => {
  it('should use the configured TTL for new records', async () => {
    const customTtlMs = 5 * 60 * 1000; // 5 minutes
    const shortService = new PaymentIdempotencyService(repo, { ttlMs: customTtlMs });
    const key = makeKey();

    const before = Date.now();
    await shortService.beginProcessing(key, uuidv4());
    const after = Date.now();

    const record = await repo.findByKey(key.value);
    const expectedExpiry = record!.createdAt.getTime() + customTtlMs;

    // Allow 1 second of clock drift.
    expect(Math.abs(record!.expiresAt.getTime() - expectedExpiry)).toBeLessThan(1000);
    expect(record!.expiresAt.getTime()).toBeGreaterThan(before + customTtlMs - 1000);
    expect(record!.expiresAt.getTime()).toBeLessThanOrEqual(after + customTtlMs + 1000);
  });

  it('a record with a 1ms TTL should appear FRESH immediately after creation', async () => {
    const oneMs = new PaymentIdempotencyService(repo, { ttlMs: 1 });
    const key = makeKey();

    await oneMs.beginProcessing(key, uuidv4());
    // The record's expiresAt = createdAt + 1ms. By the time we await check(),
    // it's almost certainly expired.
    await new Promise((resolve) => setTimeout(resolve, 5));

    const result = await oneMs.check(key);
    expect(result.type).toBe('FRESH');
  });
});
