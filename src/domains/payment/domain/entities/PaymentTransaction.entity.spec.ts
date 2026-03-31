/**
 * PaymentTransaction — unit tests.
 *
 * Verifies the lifecycle of a single charge attempt entity.
 *
 * Covers:
 *   1. create() — happy path and invariant guards.
 *   2. markSubmitted() — EXTERNAL_PG flow; MILEAGE rejection.
 *   3. succeed() — from PENDING (mileage) and SUBMITTED (PG).
 *   4. fail() — from PENDING and SUBMITTED.
 *   5. cancel() — only from PENDING.
 *   6. Terminal protection — no operation permitted after terminal state.
 *   7. Snapshot round-trip.
 */
import { PaymentTransaction } from './PaymentTransaction.entity';
import { PaymentMethod } from '../enums/PaymentMethod.enum';
import { PaymentTransactionStatus } from '../enums/PaymentTransactionStatus.enum';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { v4 as uuidv4 } from 'uuid';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const PAYMENT_ID = '550e8400-e29b-41d4-a716-446655440001';

function makeMileageTx(overrides: Partial<Parameters<typeof PaymentTransaction.create>[0]> = {}): PaymentTransaction {
  return PaymentTransaction.create({
    id:               uuidv4(),
    paymentRequestId: PAYMENT_ID,
    channel:          PaymentMethod.MILEAGE,
    amount:           10_000,
    currency:         'KRW',
    ...overrides,
  });
}

function makePgTx(): PaymentTransaction {
  return PaymentTransaction.create({
    id:               uuidv4(),
    paymentRequestId: PAYMENT_ID,
    channel:          PaymentMethod.EXTERNAL_PG,
    amount:           10_000,
    currency:         'KRW',
  });
}

// ─── create() ─────────────────────────────────────────────────────────────────

describe('create()', () => {
  it('should start in PENDING status', () => {
    expect(makeMileageTx().status).toBe(PaymentTransactionStatus.PENDING);
  });

  it('should store the channel, amount, currency', () => {
    const tx = makeMileageTx({ amount: 25_000, currency: 'KRW' });
    expect(tx.channel).toBe(PaymentMethod.MILEAGE);
    expect(tx.amount).toBe(25_000);
    expect(tx.currency).toBe('KRW');
  });

  it('should have null timestamps for transitions not yet made', () => {
    const tx = makeMileageTx();
    expect(tx.submittedAt).toBeNull();
    expect(tx.succeededAt).toBeNull();
    expect(tx.failedAt).toBeNull();
    expect(tx.cancelledAt).toBeNull();
  });

  it('should throw on MILEAGE_AND_PG channel', () => {
    expect(() => makeMileageTx({ channel: PaymentMethod.MILEAGE_AND_PG }))
      .toThrow(DomainInvariantException);
  });

  it('should throw on zero amount', () => {
    expect(() => makeMileageTx({ amount: 0 })).toThrow(DomainInvariantException);
  });

  it('should throw on negative amount', () => {
    expect(() => makeMileageTx({ amount: -1 })).toThrow(DomainInvariantException);
  });

  it('should throw on float amount', () => {
    expect(() => makeMileageTx({ amount: 1.5 })).toThrow(DomainInvariantException);
  });

  it('should throw on empty currency', () => {
    expect(() => makeMileageTx({ currency: '' })).toThrow(DomainInvariantException);
  });
});

// ─── markSubmitted() ──────────────────────────────────────────────────────────

describe('markSubmitted()', () => {
  it('should transition PENDING → SUBMITTED for EXTERNAL_PG', () => {
    const tx = makePgTx();
    tx.markSubmitted('pg-ref-001');
    expect(tx.status).toBe(PaymentTransactionStatus.SUBMITTED);
  });

  it('should store the pgReference', () => {
    const tx = makePgTx();
    tx.markSubmitted('pg-ref-001');
    expect(tx.pgReference).toBe('pg-ref-001');
  });

  it('should accept null pgReference', () => {
    const tx = makePgTx();
    tx.markSubmitted(null);
    expect(tx.status).toBe(PaymentTransactionStatus.SUBMITTED);
    expect(tx.pgReference).toBeNull();
  });

  it('should set submittedAt', () => {
    const tx = makePgTx();
    tx.markSubmitted('ref');
    expect(tx.submittedAt).not.toBeNull();
    expect(tx.submittedAt!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('should throw for MILEAGE transactions', () => {
    const tx = makeMileageTx();
    expect(() => tx.markSubmitted('ref')).toThrow(DomainInvariantException);
  });

  it('should throw if already SUBMITTED', () => {
    const tx = makePgTx();
    tx.markSubmitted('ref');
    expect(() => tx.markSubmitted('ref2')).toThrow(DomainInvariantException);
  });
});

// ─── succeed() ────────────────────────────────────────────────────────────────

describe('succeed()', () => {
  it('should transition PENDING → SUCCEEDED (mileage direct path)', () => {
    const tx = makeMileageTx();
    tx.succeed();
    expect(tx.status).toBe(PaymentTransactionStatus.SUCCEEDED);
  });

  it('should transition SUBMITTED → SUCCEEDED (PG webhook path)', () => {
    const tx = makePgTx();
    tx.markSubmitted('pg-ref');
    tx.succeed();
    expect(tx.status).toBe(PaymentTransactionStatus.SUCCEEDED);
  });

  it('should set succeededAt', () => {
    const tx = makeMileageTx();
    tx.succeed();
    expect(tx.succeededAt).not.toBeNull();
  });

  it('isTerminal should be true after succeed', () => {
    const tx = makeMileageTx();
    tx.succeed();
    expect(tx.isTerminal).toBe(true);
  });
});

// ─── fail() ───────────────────────────────────────────────────────────────────

describe('fail()', () => {
  it('should transition PENDING → FAILED', () => {
    const tx = makeMileageTx();
    tx.fail('insufficient mileage');
    expect(tx.status).toBe(PaymentTransactionStatus.FAILED);
  });

  it('should transition SUBMITTED → FAILED (PG webhook)', () => {
    const tx = makePgTx();
    tx.markSubmitted('ref');
    tx.fail('card declined');
    expect(tx.status).toBe(PaymentTransactionStatus.FAILED);
  });

  it('should store the failureReason', () => {
    const tx = makeMileageTx();
    tx.fail('insufficient mileage');
    expect(tx.failureReason).toBe('insufficient mileage');
  });

  it('should set failedAt', () => {
    const tx = makeMileageTx();
    tx.fail('reason');
    expect(tx.failedAt).not.toBeNull();
  });

  it('should throw when reason is empty', () => {
    const tx = makeMileageTx();
    expect(() => tx.fail('')).toThrow(DomainInvariantException);
  });

  it('isTerminal should be true after fail', () => {
    const tx = makeMileageTx();
    tx.fail('reason');
    expect(tx.isTerminal).toBe(true);
  });
});

// ─── cancel() ────────────────────────────────────────────────────────────────

describe('cancel()', () => {
  it('should transition PENDING → CANCELLED', () => {
    const tx = makeMileageTx();
    tx.cancel();
    expect(tx.status).toBe(PaymentTransactionStatus.CANCELLED);
  });

  it('should set cancelledAt', () => {
    const tx = makeMileageTx();
    tx.cancel();
    expect(tx.cancelledAt).not.toBeNull();
  });

  it('should throw when called from SUBMITTED', () => {
    const tx = makePgTx();
    tx.markSubmitted('ref');
    expect(() => tx.cancel()).toThrow(DomainInvariantException);
  });

  it('isTerminal should be true after cancel', () => {
    const tx = makeMileageTx();
    tx.cancel();
    expect(tx.isTerminal).toBe(true);
  });
});

// ─── Terminal protection ──────────────────────────────────────────────────────

describe('terminal protection', () => {
  it('should throw on succeed() after SUCCEEDED', () => {
    const tx = makeMileageTx();
    tx.succeed();
    expect(() => tx.succeed()).toThrow(DomainInvariantException);
  });

  it('should throw on fail() after SUCCEEDED', () => {
    const tx = makeMileageTx();
    tx.succeed();
    expect(() => tx.fail('reason')).toThrow(DomainInvariantException);
  });

  it('should throw on succeed() after FAILED', () => {
    const tx = makeMileageTx();
    tx.fail('reason');
    expect(() => tx.succeed()).toThrow(DomainInvariantException);
  });

  it('should throw on fail() after FAILED', () => {
    const tx = makeMileageTx();
    tx.fail('first failure');
    expect(() => tx.fail('second failure')).toThrow(DomainInvariantException);
  });

  it('should throw on any mutation after CANCELLED', () => {
    const tx = makeMileageTx();
    tx.cancel();
    expect(() => tx.succeed()).toThrow(DomainInvariantException);
    expect(() => tx.fail('reason')).toThrow(DomainInvariantException);
  });
});

// ─── Snapshot round-trip ──────────────────────────────────────────────────────

describe('snapshot round-trip', () => {
  it('should reconstitute to equivalent state (mileage, pending)', () => {
    const tx = makeMileageTx();
    const reconstituted = PaymentTransaction.reconstitute(tx.toSnapshot());

    expect(reconstituted.status).toBe(tx.status);
    expect(reconstituted.channel).toBe(tx.channel);
    expect(reconstituted.amount).toBe(tx.amount);
    expect(reconstituted.currency).toBe(tx.currency);
    expect(reconstituted.paymentRequestId).toBe(tx.paymentRequestId);
  });

  it('should reconstitute after succeed()', () => {
    const tx = makeMileageTx();
    tx.succeed();
    const r = PaymentTransaction.reconstitute(tx.toSnapshot());
    expect(r.status).toBe(PaymentTransactionStatus.SUCCEEDED);
    expect(r.succeededAt).not.toBeNull();
    expect(r.isTerminal).toBe(true);
  });

  it('should reconstitute after markSubmitted() + fail()', () => {
    const tx = makePgTx();
    tx.markSubmitted('pg-ref-999');
    tx.fail('card expired');
    const r = PaymentTransaction.reconstitute(tx.toSnapshot());
    expect(r.status).toBe(PaymentTransactionStatus.FAILED);
    expect(r.pgReference).toBe('pg-ref-999');
    expect(r.failureReason).toBe('card expired');
    expect(r.submittedAt).not.toBeNull();
    expect(r.failedAt).not.toBeNull();
  });
});
