/**
 * InMemoryPaymentRequestRepository + InMemoryPaymentTransactionRepository
 * — unit tests.
 *
 * Covers:
 *   1. save() — insert, update, optimistic concurrency, idempotency key registration.
 *   2. findById() — happy path, not found, deep-clone isolation.
 *   3. findByTradeId() — found, not found.
 *   4. findByPayerId() — multiple results, newest-first ordering, empty.
 *   5. findByStatus() — filtering, limit, oldest-first ordering.
 *   6. findByIdempotencyKey() — registered key, unknown key, reflects updates.
 *   7. existsById() / existsByTradeId().
 *   8. seed() / size / clear().
 *   9. InMemoryPaymentTransactionRepository — findById, findByPaymentRequestId,
 *      findByPgReference, synchronisation with paymentRepo.save().
 */

import { v4 as uuidv4 } from 'uuid';
import { InMemoryPaymentRequestRepository } from './InMemoryPaymentRequestRepository';
import { InMemoryPaymentTransactionRepository } from './InMemoryPaymentTransactionRepository';
import { PaymentRequest } from '../../domain/entities/PaymentRequest.entity';
import { PaymentId } from '../../domain/value-objects/PaymentId.vo';
import { PaymentMethod } from '../../domain/enums/PaymentMethod.enum';
import { PaymentStatus } from '../../domain/enums/PaymentStatus.enum';
import { PaymentTransactionStatus } from '../../domain/enums/PaymentTransactionStatus.enum';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makePayment(overrides: {
  tradeId?: string;
  payerId?: string;
  amount?: number;
  currency?: string;
  paymentMethod?: PaymentMethod;
} = {}): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       overrides.tradeId       ?? uuidv4(),
    payerId:       overrides.payerId       ?? 'usr_buyer_001',
    amount:        overrides.amount        ?? 50_000,
    currency:      overrides.currency      ?? 'KRW',
    paymentMethod: overrides.paymentMethod ?? PaymentMethod.MILEAGE,
    correlationId: uuidv4(),
  });
}

/**
 * Save a payment, begin a MILEAGE attempt, and return both the payment and
 * the transaction ID. The payment is at version 1 (post-first-save).
 */
async function paymentInProcessing(
  repo: InMemoryPaymentRequestRepository,
  overrides: { tradeId?: string; payerId?: string } = {},
): Promise<{ payment: PaymentRequest; txId: string }> {
  const payment = makePayment(overrides);
  await repo.save(payment);

  // Reload to get version 1 from the store before mutating.
  const loaded = await repo.findById(payment.id);
  const txId = uuidv4();
  loaded!.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', uuidv4());
  await repo.save(loaded!);

  const reloaded = await repo.findById(payment.id);
  return { payment: reloaded!, txId };
}

// ─── Test setup ───────────────────────────────────────────────────────────────

let paymentRepo: InMemoryPaymentRequestRepository;
let txRepo: InMemoryPaymentTransactionRepository;

beforeEach(() => {
  paymentRepo = new InMemoryPaymentRequestRepository();
  txRepo      = new InMemoryPaymentTransactionRepository(paymentRepo);
});

// ─── save() — insert path ─────────────────────────────────────────────────────

describe('save() — insert', () => {
  it('should persist a new payment request', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    expect(paymentRepo.size).toBe(1);
  });

  it('should store the snapshot with version 1 on first save', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    const stored = paymentRepo._store.get(payment.id.value);
    expect(stored?.version).toBe(1);
  });

  it('should store correct scalar fields', async () => {
    const tradeId = uuidv4();
    const payment = makePayment({ tradeId, payerId: 'usr_payer', amount: 30_000 });
    await paymentRepo.save(payment);

    const stored = paymentRepo._store.get(payment.id.value)!;
    expect(stored.tradeId).toBe(tradeId);
    expect(stored.payerId).toBe('usr_payer');
    expect(stored.amount).toBe(30_000);
    expect(stored.status).toBe(PaymentStatus.PENDING);
  });

  it('should register idempotency key when provided', async () => {
    const payment = makePayment();
    const key = 'idem-key-001';
    await paymentRepo.save(payment, key);

    expect(paymentRepo._idempotencyKeys.get(key)).toBe(payment.id.value);
  });

  it('should NOT register idempotency key when not provided', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    expect(paymentRepo._idempotencyKeys.size).toBe(0);
  });
});

// ─── save() — update path ─────────────────────────────────────────────────────

describe('save() — update', () => {
  it('should increment version on each save', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment); // version 0 → stored as 1

    const loaded = await paymentRepo.findById(payment.id);
    const txId = uuidv4();
    loaded!.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', uuidv4());
    await paymentRepo.save(loaded!); // version 1 → stored as 2

    const stored = paymentRepo._store.get(payment.id.value);
    expect(stored?.version).toBe(2);
  });

  it('should update the stored status', async () => {
    const { payment, txId } = await paymentInProcessing(paymentRepo);

    payment.recordSuccess(txId, uuidv4());
    await paymentRepo.save(payment);

    const stored = paymentRepo._store.get(payment.id.value)!;
    expect(stored.status).toBe(PaymentStatus.SUCCEEDED);
  });

  it('should persist transaction records inside the snapshot', async () => {
    const { payment } = await paymentInProcessing(paymentRepo);

    const stored = paymentRepo._store.get(payment.id.value)!;
    expect(stored.transactions).toHaveLength(1);
    expect(stored.transactions[0].status).toBe(PaymentTransactionStatus.PENDING);
  });

  it('should throw ConcurrencyConflictException on version mismatch', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment); // version 1 stored

    // Load twice — both at version 1.
    const a = await paymentRepo.findById(payment.id);
    const b = await paymentRepo.findById(payment.id);

    a!.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', uuidv4());
    await paymentRepo.save(a!); // succeeds — stored version becomes 2

    b!.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', uuidv4());
    // b still has version 1 — stored is now 2 → conflict
    await expect(paymentRepo.save(b!)).rejects.toThrow(ConcurrencyConflictException);
  });

  it('should NOT overwrite idempotency key on subsequent saves', async () => {
    const payment = makePayment();
    const key = 'idem-key-002';
    await paymentRepo.save(payment, key); // key registered on first save

    const loaded = await paymentRepo.findById(payment.id);
    loaded!.cancel('test', uuidv4());
    await paymentRepo.save(loaded!); // second save without key — key must remain

    expect(paymentRepo._idempotencyKeys.get(key)).toBe(payment.id.value);
  });
});

// ─── findById() ───────────────────────────────────────────────────────────────

describe('findById()', () => {
  it('should return the payment request for a known ID', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    const loaded = await paymentRepo.findById(payment.id);
    expect(loaded).toBeDefined();
    expect(loaded!.id.value).toBe(payment.id.value);
  });

  it('should return undefined for an unknown ID', async () => {
    const result = await paymentRepo.findById(PaymentId.from(uuidv4()));
    expect(result).toBeUndefined();
  });

  it('should return a deep clone — mutating the loaded entity does not affect the store', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    const loaded = await paymentRepo.findById(payment.id);
    loaded!.cancel('test cancel', uuidv4()); // mutate in memory only — NOT saved

    const reloaded = await paymentRepo.findById(payment.id);
    expect(reloaded!.status).toBe(PaymentStatus.PENDING); // store unchanged
  });

  it('should return a PaymentRequest with correct status', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    const loaded = await paymentRepo.findById(payment.id);
    expect(loaded!.status).toBe(PaymentStatus.PENDING);
  });
});

// ─── findByTradeId() ──────────────────────────────────────────────────────────

describe('findByTradeId()', () => {
  it('should return the payment for a known tradeId', async () => {
    const tradeId = uuidv4();
    const payment = makePayment({ tradeId });
    await paymentRepo.save(payment);

    const result = await paymentRepo.findByTradeId(tradeId);
    expect(result).toBeDefined();
    expect(result!.tradeId).toBe(tradeId);
  });

  it('should return undefined for an unknown tradeId', async () => {
    const result = await paymentRepo.findByTradeId(uuidv4());
    expect(result).toBeUndefined();
  });

  it('should not return a payment for a different tradeId', async () => {
    await paymentRepo.save(makePayment({ tradeId: uuidv4() }));

    const result = await paymentRepo.findByTradeId(uuidv4()); // different ID
    expect(result).toBeUndefined();
  });
});

// ─── findByPayerId() ──────────────────────────────────────────────────────────

describe('findByPayerId()', () => {
  it('should return all payments for a payer', async () => {
    const payerId = 'usr_buyer_abc';
    await paymentRepo.save(makePayment({ payerId }));
    await paymentRepo.save(makePayment({ payerId }));

    const results = await paymentRepo.findByPayerId(payerId);
    expect(results).toHaveLength(2);
  });

  it('should return newest-first', async () => {
    const payerId = 'usr_buyer_order_test';

    const first = makePayment({ payerId });
    await paymentRepo.save(first);

    // Small artificial delay to ensure distinct createdAt timestamps.
    await new Promise((r) => setTimeout(r, 2));

    const second = makePayment({ payerId });
    await paymentRepo.save(second);

    const results = await paymentRepo.findByPayerId(payerId);
    expect(results[0].id.value).toBe(second.id.value); // newest first
    expect(results[1].id.value).toBe(first.id.value);
  });

  it('should return empty array when payer has no payments', async () => {
    const results = await paymentRepo.findByPayerId('usr_nobody');
    expect(results).toHaveLength(0);
  });

  it('should not include payments for other payers', async () => {
    await paymentRepo.save(makePayment({ payerId: 'usr_A' }));
    await paymentRepo.save(makePayment({ payerId: 'usr_B' }));

    const results = await paymentRepo.findByPayerId('usr_A');
    expect(results).toHaveLength(1);
    expect(results[0].payerId).toBe('usr_A');
  });
});

// ─── findByStatus() ───────────────────────────────────────────────────────────

describe('findByStatus()', () => {
  it('should return payments matching the given status', async () => {
    await paymentRepo.save(makePayment());
    await paymentRepo.save(makePayment());

    const pending = await paymentRepo.findByStatus(PaymentStatus.PENDING);
    expect(pending).toHaveLength(2);
  });

  it('should not include payments in other statuses', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    const succeeded = await paymentRepo.findByStatus(PaymentStatus.SUCCEEDED);
    expect(succeeded).toHaveLength(0);
  });

  it('should respect the limit parameter', async () => {
    for (let i = 0; i < 5; i++) {
      await paymentRepo.save(makePayment());
    }

    const results = await paymentRepo.findByStatus(PaymentStatus.PENDING, 3);
    expect(results).toHaveLength(3);
  });

  it('should default to limit 100', async () => {
    for (let i = 0; i < 10; i++) {
      await paymentRepo.save(makePayment());
    }

    const results = await paymentRepo.findByStatus(PaymentStatus.PENDING);
    expect(results).toHaveLength(10); // all 10 — well under the 100 default
  });

  it('should return oldest-first (FIFO job processing order)', async () => {
    const payerId = 'usr_status_order';

    const first = makePayment({ payerId });
    await paymentRepo.save(first);

    await new Promise((r) => setTimeout(r, 2));

    const second = makePayment({ payerId });
    await paymentRepo.save(second);

    const results = await paymentRepo.findByStatus(PaymentStatus.PENDING);
    const ids = results.filter((p) => p.payerId === payerId).map((p) => p.id.value);
    expect(ids[0]).toBe(first.id.value); // oldest first
    expect(ids[1]).toBe(second.id.value);
  });
});

// ─── findByIdempotencyKey() ───────────────────────────────────────────────────

describe('findByIdempotencyKey()', () => {
  it('should return the payment for a registered key', async () => {
    const payment = makePayment();
    const key = 'idem-key-find-001';
    await paymentRepo.save(payment, key);

    const result = await paymentRepo.findByIdempotencyKey(key);
    expect(result).toBeDefined();
    expect(result!.id.value).toBe(payment.id.value);
  });

  it('should return undefined for an unknown key', async () => {
    const result = await paymentRepo.findByIdempotencyKey('no-such-key');
    expect(result).toBeUndefined();
  });

  it('should reflect the latest saved state of the payment', async () => {
    const payment = makePayment();
    const key = 'idem-key-find-002';
    await paymentRepo.save(payment, key);

    // Transition the payment to CANCELLED.
    const loaded = await paymentRepo.findById(payment.id);
    loaded!.cancel('buyer cancelled', uuidv4());
    await paymentRepo.save(loaded!);

    const result = await paymentRepo.findByIdempotencyKey(key);
    expect(result!.status).toBe(PaymentStatus.CANCELLED);
  });

  it('should allow multiple payments each with a different key', async () => {
    const p1 = makePayment();
    const p2 = makePayment();
    await paymentRepo.save(p1, 'key-A');
    await paymentRepo.save(p2, 'key-B');

    expect((await paymentRepo.findByIdempotencyKey('key-A'))!.id.value).toBe(p1.id.value);
    expect((await paymentRepo.findByIdempotencyKey('key-B'))!.id.value).toBe(p2.id.value);
  });
});

// ─── existsById() ─────────────────────────────────────────────────────────────

describe('existsById()', () => {
  it('should return true for a saved payment', async () => {
    const payment = makePayment();
    await paymentRepo.save(payment);

    expect(await paymentRepo.existsById(payment.id)).toBe(true);
  });

  it('should return false for an unknown ID', async () => {
    expect(await paymentRepo.existsById(PaymentId.from(uuidv4()))).toBe(false);
  });
});

// ─── existsByTradeId() ────────────────────────────────────────────────────────

describe('existsByTradeId()', () => {
  it('should return true when a payment exists for the trade', async () => {
    const tradeId = uuidv4();
    await paymentRepo.save(makePayment({ tradeId }));

    expect(await paymentRepo.existsByTradeId(tradeId)).toBe(true);
  });

  it('should return false when no payment exists for the trade', async () => {
    expect(await paymentRepo.existsByTradeId(uuidv4())).toBe(false);
  });
});

// ─── seed() / size / clear() ──────────────────────────────────────────────────

describe('seed() / size / clear()', () => {
  it('seed() should add the payment at version 1', () => {
    const payment = makePayment();
    paymentRepo.seed(payment);

    expect(paymentRepo.size).toBe(1);
    expect(paymentRepo._store.get(payment.id.value)?.version).toBe(1);
  });

  it('seed() with version > 0 should preserve the version', () => {
    const payment = PaymentRequest.reconstitute({
      id:                   uuidv4(),
      tradeId:              uuidv4(),
      payerId:              'usr_seed',
      amount:               10_000,
      currency:             'KRW',
      paymentMethod:        PaymentMethod.MILEAGE,
      status:               PaymentStatus.FAILED,
      currentTransactionId: null,
      failureReason:        'seeded failure',
      version:              5,
      createdAt:            new Date(),
      updatedAt:            new Date(),
      transactions:         [],
    });
    paymentRepo.seed(payment);

    expect(paymentRepo._store.get(payment.id.value)?.version).toBe(5);
  });

  it('size should return the number of stored payments', async () => {
    expect(paymentRepo.size).toBe(0);
    await paymentRepo.save(makePayment());
    expect(paymentRepo.size).toBe(1);
    await paymentRepo.save(makePayment());
    expect(paymentRepo.size).toBe(2);
  });

  it('clear() should remove all payments and idempotency keys', async () => {
    await paymentRepo.save(makePayment(), 'idem-clear-test');
    paymentRepo.clear();

    expect(paymentRepo.size).toBe(0);
    expect(paymentRepo._idempotencyKeys.size).toBe(0);
  });
});

// ─── InMemoryPaymentTransactionRepository ─────────────────────────────────────

describe('InMemoryPaymentTransactionRepository', () => {
  // ─── findById() ───────────────────────────────────────────────────────────

  describe('findById()', () => {
    it('should find a transaction by ID after the payment is saved', async () => {
      const { txId } = await paymentInProcessing(paymentRepo);

      const tx = await txRepo.findById(txId);
      expect(tx).toBeDefined();
      expect(tx!.id).toBe(txId);
    });

    it('should return undefined for an unknown transaction ID', async () => {
      const tx = await txRepo.findById(uuidv4());
      expect(tx).toBeUndefined();
    });

    it('should return a deep clone — mutating the date on the snapshot does not affect the store', async () => {
      const { txId } = await paymentInProcessing(paymentRepo);

      const tx = await txRepo.findById(txId);
      // Mutate the Date object on the returned clone.
      tx!.createdAt.setFullYear(2000);

      const reloaded = await txRepo.findById(txId);
      // The store's createdAt should be unaffected.
      expect(reloaded!.createdAt.getFullYear()).not.toBe(2000);
    });

    it('should reflect the updated transaction status after paymentRepo.save()', async () => {
      const { payment, txId } = await paymentInProcessing(paymentRepo);

      payment.recordSuccess(txId, uuidv4());
      await paymentRepo.save(payment);

      const tx = await txRepo.findById(txId);
      expect(tx!.status).toBe(PaymentTransactionStatus.SUCCEEDED);
    });
  });

  // ─── findByPaymentRequestId() ─────────────────────────────────────────────

  describe('findByPaymentRequestId()', () => {
    it('should return all transactions for a payment request', async () => {
      const { payment } = await paymentInProcessing(paymentRepo);

      const txs = await txRepo.findByPaymentRequestId(payment.id.value);
      expect(txs).toHaveLength(1);
    });

    it('should return an empty array for a payment request with no transactions', async () => {
      const payment = makePayment();
      await paymentRepo.save(payment);

      const txs = await txRepo.findByPaymentRequestId(payment.id.value);
      expect(txs).toHaveLength(0);
    });

    it('should return an empty array for an unknown paymentRequestId', async () => {
      const txs = await txRepo.findByPaymentRequestId(uuidv4());
      expect(txs).toHaveLength(0);
    });

    it('should include all retry transactions', async () => {
      // First attempt — fail it.
      const { payment: p1, txId: txId1 } = await paymentInProcessing(paymentRepo);
      p1.recordFailure(txId1, 'insufficient mileage', uuidv4());
      await paymentRepo.save(p1);

      // Second attempt — retry.
      const loaded = await paymentRepo.findById(p1.id);
      const txId2 = uuidv4();
      loaded!.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', uuidv4());
      await paymentRepo.save(loaded!);

      const txs = await txRepo.findByPaymentRequestId(p1.id.value);
      expect(txs).toHaveLength(2);
    });

    it('should return correct paymentRequestId on each snapshot', async () => {
      const { payment, txId } = await paymentInProcessing(paymentRepo);

      const txs = await txRepo.findByPaymentRequestId(payment.id.value);
      expect(txs[0].paymentRequestId).toBe(payment.id.value);
      expect(txs[0].id).toBe(txId);
    });
  });

  // ─── findByPgReference() ──────────────────────────────────────────────────

  describe('findByPgReference()', () => {
    it('should find a transaction by pgReference after markSubmitted', async () => {
      const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
      await paymentRepo.save(payment);

      const loaded = await paymentRepo.findById(payment.id);
      const txId = uuidv4();
      loaded!.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', uuidv4());
      loaded!.markTransactionSubmitted(txId, 'pg-ref-webhook-001', uuidv4());
      await paymentRepo.save(loaded!);

      const tx = await txRepo.findByPgReference('pg-ref-webhook-001');
      expect(tx).toBeDefined();
      expect(tx!.id).toBe(txId);
      expect(tx!.pgReference).toBe('pg-ref-webhook-001');
    });

    it('should return undefined for an unknown pgReference', async () => {
      const tx = await txRepo.findByPgReference('pg-ref-does-not-exist');
      expect(tx).toBeUndefined();
    });

    it('should not match transactions with null pgReference', async () => {
      const { txId } = await paymentInProcessing(paymentRepo); // MILEAGE — no pgReference
      const storedTx = await txRepo.findById(txId);
      expect(storedTx!.pgReference).toBeNull();

      // Searching by 'null' string should not match.
      const result = await txRepo.findByPgReference('null');
      expect(result).toBeUndefined();
    });

    it('should return the updated snapshot after the transaction succeeds', async () => {
      const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
      await paymentRepo.save(payment);

      const step1 = await paymentRepo.findById(payment.id);
      const txId = uuidv4();
      step1!.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', uuidv4());
      step1!.markTransactionSubmitted(txId, 'pg-ref-succeed-test', uuidv4());
      await paymentRepo.save(step1!);

      const step2 = await paymentRepo.findById(payment.id);
      step2!.recordSuccess(txId, uuidv4());
      await paymentRepo.save(step2!);

      const tx = await txRepo.findByPgReference('pg-ref-succeed-test');
      expect(tx!.status).toBe(PaymentTransactionStatus.SUCCEEDED);
      expect(tx!.succeededAt).not.toBeNull();
    });
  });

  // ─── Synchronisation ──────────────────────────────────────────────────────

  describe('synchronisation with paymentRepo', () => {
    it('txRepo should see no transactions before first save', async () => {
      const payment = makePayment();
      // Not saved yet — txRepo has nothing.
      const txs = await txRepo.findByPaymentRequestId(payment.id.value);
      expect(txs).toHaveLength(0);
    });

    it('txRepo should reflect state immediately after paymentRepo.save()', async () => {
      const { payment, txId } = await paymentInProcessing(paymentRepo);

      const tx = await txRepo.findById(txId);
      expect(tx!.paymentRequestId).toBe(payment.id.value);
    });

    it('txRepo should isolate payments from different payment requests', async () => {
      const { payment: p1 } = await paymentInProcessing(paymentRepo, { tradeId: uuidv4() });
      const { txId: txId2 }  = await paymentInProcessing(paymentRepo, { tradeId: uuidv4() });

      const txsForP1 = await txRepo.findByPaymentRequestId(p1.id.value);
      expect(txsForP1.every((t) => t.paymentRequestId === p1.id.value)).toBe(true);

      // The second payment's transaction should NOT appear under p1.
      const ids = txsForP1.map((t) => t.id);
      expect(ids).not.toContain(txId2);
    });
  });
});
