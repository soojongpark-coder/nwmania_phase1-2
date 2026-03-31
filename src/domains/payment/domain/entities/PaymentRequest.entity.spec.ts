/**
 * PaymentRequest — unit tests.
 *
 * Verifies the aggregate root lifecycle, transition guards, event emission,
 * transaction management, and snapshot round-trip.
 *
 * Covers:
 *   1.  create() — happy path, invariant guards.
 *   2.  beginAttempt() — initial attempt and retry, invalid states.
 *   3.  markTransactionSubmitted() — PG flow; wrong state guards.
 *   4.  recordSuccess() — mileage and PG paths, terminal protection.
 *   5.  recordFailure() — stores reason, sets failed state.
 *   6.  cancel() — from PENDING / PROCESSING / FAILED; terminal protection.
 *   7.  Stale transaction guard — mismatched transactionId rejected.
 *   8.  Retry flow — FAILED → PROCESSING via second beginAttempt().
 *   9.  Audit trail — all transactions preserved after retry.
 *   10. Domain events — correct events emitted at each step.
 *   11. isTerminal — correct for SUCCEEDED, CANCELLED; false otherwise.
 *   12. Snapshot round-trip.
 */
import { PaymentRequest } from './PaymentRequest.entity';
import { PaymentMethod } from '../enums/PaymentMethod.enum';
import { PaymentStatus } from '../enums/PaymentStatus.enum';
import { PaymentTransactionStatus } from '../enums/PaymentTransactionStatus.enum';
import { InvalidPaymentTransitionException } from '../exceptions/InvalidPaymentTransitionException';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import {
  PaymentRequestCreated,
  PaymentAttemptStarted,
  PaymentTransactionSubmitted,
  PaymentSucceeded,
  PaymentFailed,
  PaymentCancelled,
} from '../events/PaymentEvents';
import { v4 as uuidv4 } from 'uuid';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID    = 'corr-test';
const TRADE  = 'trade-uuid-001';
const PAYER  = 'usr_buyer';

function makePayment(overrides: Partial<Parameters<typeof PaymentRequest.create>[0]> = {}): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       TRADE,
    payerId:       PAYER,
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.MILEAGE,
    correlationId: CID,
    ...overrides,
  });
}

/** Create a payment and begin a MILEAGE attempt. Returns { payment, txId }. */
function paymentInProcessing(method = PaymentMethod.MILEAGE): { payment: PaymentRequest; txId: string } {
  const payment = makePayment({ paymentMethod: method });
  payment.pullDomainEvents(); // consume creation event
  const txId = uuidv4();
  payment.beginAttempt(txId, method, 50_000, 'KRW', CID);
  payment.pullDomainEvents(); // consume attempt event
  return { payment, txId };
}

// ─── create() ─────────────────────────────────────────────────────────────────

describe('create()', () => {
  it('should start in PENDING status', () => {
    expect(makePayment().status).toBe(PaymentStatus.PENDING);
  });

  it('should store tradeId, payerId, amount, currency, paymentMethod', () => {
    const p = makePayment({ amount: 25_000, paymentMethod: PaymentMethod.EXTERNAL_PG });
    expect(p.tradeId).toBe(TRADE);
    expect(p.payerId).toBe(PAYER);
    expect(p.amount).toBe(25_000);
    expect(p.currency).toBe('KRW');
    expect(p.paymentMethod).toBe(PaymentMethod.EXTERNAL_PG);
  });

  it('should have no transactions initially', () => {
    expect(makePayment().transactions).toHaveLength(0);
    expect(makePayment().currentTransaction).toBeNull();
    expect(makePayment().attemptCount).toBe(0);
  });

  it('should have null failureReason initially', () => {
    expect(makePayment().failureReason).toBeNull();
  });

  it('should throw when tradeId is empty', () => {
    expect(() => makePayment({ tradeId: '' })).toThrow(DomainInvariantException);
  });

  it('should throw when payerId is empty', () => {
    expect(() => makePayment({ payerId: '' })).toThrow(DomainInvariantException);
  });

  it('should throw when amount is zero', () => {
    expect(() => makePayment({ amount: 0 })).toThrow(DomainInvariantException);
  });

  it('should throw when amount is negative', () => {
    expect(() => makePayment({ amount: -100 })).toThrow(DomainInvariantException);
  });

  it('should throw when amount is a float', () => {
    expect(() => makePayment({ amount: 1.5 })).toThrow(DomainInvariantException);
  });

  it('should throw when currency is empty', () => {
    expect(() => makePayment({ currency: '' })).toThrow(DomainInvariantException);
  });

  it('should raise exactly one PaymentRequestCreated event', () => {
    const p = makePayment();
    const events = p.pullDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(PaymentRequestCreated);
  });

  it('PaymentRequestCreated event should carry correct data', () => {
    const p = makePayment({ amount: 30_000, paymentMethod: PaymentMethod.MILEAGE });
    const event = p.pullDomainEvents()[0] as PaymentRequestCreated;
    expect(event.tradeId).toBe(TRADE);
    expect(event.payerId).toBe(PAYER);
    expect(event.amount).toBe(30_000);
    expect(event.currency).toBe('KRW');
    expect(event.paymentMethod).toBe(PaymentMethod.MILEAGE);
  });
});

// ─── beginAttempt() ───────────────────────────────────────────────────────────

describe('beginAttempt()', () => {
  it('should transition PENDING → PROCESSING', () => {
    const { payment } = paymentInProcessing();
    expect(payment.status).toBe(PaymentStatus.PROCESSING);
  });

  it('should create a transaction and set it as currentTransaction', () => {
    const { payment, txId } = paymentInProcessing();
    expect(payment.transactions).toHaveLength(1);
    expect(payment.currentTransaction).not.toBeNull();
    expect(payment.currentTransaction!.id).toBe(txId);
  });

  it('transaction should start in PENDING status', () => {
    const { payment } = paymentInProcessing();
    expect(payment.currentTransaction!.status).toBe(PaymentTransactionStatus.PENDING);
  });

  it('should set attemptCount to 1', () => {
    const { payment } = paymentInProcessing();
    expect(payment.attemptCount).toBe(1);
  });

  it('should clear failureReason on retry', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'insufficient mileage', CID);
    payment.pullDomainEvents();

    const txId2 = uuidv4();
    payment.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    expect(payment.failureReason).toBeNull();
  });

  it('should throw when status is PROCESSING (concurrent attempt)', () => {
    const { payment } = paymentInProcessing();
    expect(() =>
      payment.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', CID),
    ).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw when status is SUCCEEDED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(() =>
      payment.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', CID),
    ).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw when status is CANCELLED', () => {
    const p = makePayment();
    p.cancel('timeout', CID);
    expect(() =>
      p.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', CID),
    ).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw when channel is MILEAGE_AND_PG', () => {
    const p = makePayment({ paymentMethod: PaymentMethod.MILEAGE_AND_PG });
    expect(() =>
      p.beginAttempt(uuidv4(), PaymentMethod.MILEAGE_AND_PG, 50_000, 'KRW', CID),
    ).toThrow(DomainInvariantException);
  });

  it('should throw when currency mismatches the request', () => {
    const p = makePayment({ currency: 'KRW' });
    expect(() =>
      p.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'USD', CID),
    ).toThrow(DomainInvariantException);
  });

  it('should throw on duplicate transactionId', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    // Try to reuse the same transactionId for the retry
    expect(() =>
      payment.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', CID),
    ).toThrow(DomainInvariantException);
  });

  it('should raise a PaymentAttemptStarted event', () => {
    const p = makePayment();
    p.pullDomainEvents();
    const txId = uuidv4();
    p.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    const events = p.pullDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(PaymentAttemptStarted);
    const event = events[0] as PaymentAttemptStarted;
    expect(event.transactionId).toBe(txId);
    expect(event.channel).toBe(PaymentMethod.MILEAGE);
    expect(event.attemptNumber).toBe(1);
  });
});

// ─── markTransactionSubmitted() ───────────────────────────────────────────────

describe('markTransactionSubmitted()', () => {
  it('should transition the transaction to SUBMITTED', () => {
    const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
    payment.pullDomainEvents();
    const txId = uuidv4();
    payment.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', CID);
    payment.pullDomainEvents();

    payment.markTransactionSubmitted(txId, 'pg-ref-xyz', CID);
    expect(payment.currentTransaction!.status).toBe(PaymentTransactionStatus.SUBMITTED);
    expect(payment.currentTransaction!.pgReference).toBe('pg-ref-xyz');
  });

  it('should not change PaymentRequest status (stays PROCESSING)', () => {
    const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
    payment.pullDomainEvents();
    const txId = uuidv4();
    payment.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', CID);
    payment.pullDomainEvents();
    payment.markTransactionSubmitted(txId, 'ref', CID);
    expect(payment.status).toBe(PaymentStatus.PROCESSING);
  });

  it('should raise a PaymentTransactionSubmitted event', () => {
    const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
    payment.pullDomainEvents();
    const txId = uuidv4();
    payment.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', CID);
    payment.pullDomainEvents();
    payment.markTransactionSubmitted(txId, 'pg-ref', CID);
    const events = payment.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(PaymentTransactionSubmitted);
    expect((events[0] as PaymentTransactionSubmitted).pgReference).toBe('pg-ref');
  });

  it('should throw when status is not PROCESSING', () => {
    const p = makePayment();
    expect(() => p.markTransactionSubmitted('any-id', null, CID))
      .toThrow(DomainInvariantException);
  });

  it('should throw when transactionId does not match current', () => {
    const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
    payment.pullDomainEvents();
    const txId = uuidv4();
    payment.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', CID);
    expect(() => payment.markTransactionSubmitted('wrong-id', null, CID))
      .toThrow(DomainInvariantException);
  });
});

// ─── recordSuccess() ──────────────────────────────────────────────────────────

describe('recordSuccess()', () => {
  it('should transition PROCESSING → SUCCEEDED (mileage path)', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
  });

  it('should transition PROCESSING → SUCCEEDED (PG webhook path)', () => {
    const payment = makePayment({ paymentMethod: PaymentMethod.EXTERNAL_PG });
    payment.pullDomainEvents();
    const txId = uuidv4();
    payment.beginAttempt(txId, PaymentMethod.EXTERNAL_PG, 50_000, 'KRW', CID);
    payment.pullDomainEvents();
    payment.markTransactionSubmitted(txId, 'pg-ref', CID);
    payment.pullDomainEvents();
    payment.recordSuccess(txId, CID);
    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
  });

  it('should mark the transaction SUCCEEDED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    const tx = payment.transactions.find((t) => t.id === txId)!;
    expect(tx.status).toBe(PaymentTransactionStatus.SUCCEEDED);
  });

  it('currentTransaction should be null after success', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(payment.currentTransaction).toBeNull();
  });

  it('should be terminal after success', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(payment.isTerminal).toBe(true);
  });

  it('should raise a PaymentSucceeded event', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    const events = payment.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(PaymentSucceeded);
    const event = events[0] as PaymentSucceeded;
    expect(event.transactionId).toBe(txId);
    expect(event.amount).toBe(50_000);
    expect(event.paymentMethod).toBe(PaymentMethod.MILEAGE);
  });

  it('should throw when status is not PROCESSING', () => {
    const p = makePayment();
    expect(() => p.recordSuccess('any-id', CID)).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw on stale transactionId', () => {
    const { payment } = paymentInProcessing();
    expect(() => payment.recordSuccess('stale-tx-id', CID)).toThrow(DomainInvariantException);
  });
});

// ─── recordFailure() ──────────────────────────────────────────────────────────

describe('recordFailure()', () => {
  it('should transition PROCESSING → FAILED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'insufficient mileage', CID);
    expect(payment.status).toBe(PaymentStatus.FAILED);
  });

  it('should store the failureReason', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'insufficient mileage', CID);
    expect(payment.failureReason).toBe('insufficient mileage');
  });

  it('should mark the transaction FAILED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    const tx = payment.transactions.find((t) => t.id === txId)!;
    expect(tx.status).toBe(PaymentTransactionStatus.FAILED);
    expect(tx.failureReason).toBe('reason');
  });

  it('currentTransaction should be null after failure', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    expect(payment.currentTransaction).toBeNull();
  });

  it('should NOT be terminal after failure (can retry)', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    expect(payment.isTerminal).toBe(false);
  });

  it('should raise a PaymentFailed event', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'card declined', CID);
    const events = payment.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(PaymentFailed);
    expect((events[0] as PaymentFailed).failureReason).toBe('card declined');
  });

  it('should throw when status is not PROCESSING', () => {
    const p = makePayment();
    expect(() => p.recordFailure('any', 'reason', CID)).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw on stale transactionId', () => {
    const { payment } = paymentInProcessing();
    expect(() => payment.recordFailure('stale-id', 'reason', CID)).toThrow(DomainInvariantException);
  });
});

// ─── cancel() ────────────────────────────────────────────────────────────────

describe('cancel()', () => {
  it('should transition PENDING → CANCELLED', () => {
    const p = makePayment();
    p.pullDomainEvents();
    p.cancel('trade cancelled', CID);
    expect(p.status).toBe(PaymentStatus.CANCELLED);
  });

  it('should transition PROCESSING → CANCELLED and void the active transaction', () => {
    const { payment } = paymentInProcessing();
    payment.cancel('timeout', CID);
    expect(payment.status).toBe(PaymentStatus.CANCELLED);
    // Transaction should be CANCELLED (was PENDING when cancel was called)
    expect(payment.transactions[0].status).toBe(PaymentTransactionStatus.CANCELLED);
  });

  it('should transition FAILED → CANCELLED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();
    payment.cancel('giving up', CID);
    expect(payment.status).toBe(PaymentStatus.CANCELLED);
  });

  it('should be terminal after CANCELLED', () => {
    const p = makePayment();
    p.cancel('reason', CID);
    expect(p.isTerminal).toBe(true);
  });

  it('should raise a PaymentCancelled event', () => {
    const p = makePayment();
    p.pullDomainEvents();
    p.cancel('trade cancelled', CID);
    const events = p.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(PaymentCancelled);
    const event = events[0] as PaymentCancelled;
    expect(event.reason).toBe('trade cancelled');
    expect(event.previousStatus).toBe(PaymentStatus.PENDING);
  });

  it('PaymentCancelled event should carry previousStatus = PROCESSING', () => {
    const { payment } = paymentInProcessing();
    payment.cancel('timeout', CID);
    const events = payment.pullDomainEvents();
    expect((events[0] as PaymentCancelled).previousStatus).toBe(PaymentStatus.PROCESSING);
  });

  it('should throw when already SUCCEEDED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(() => payment.cancel('reason', CID)).toThrow(InvalidPaymentTransitionException);
  });

  it('should throw when already CANCELLED', () => {
    const p = makePayment();
    p.cancel('first', CID);
    expect(() => p.cancel('second', CID)).toThrow(InvalidPaymentTransitionException);
  });
});

// ─── Retry flow ────────────────────────────────────────────────────────────────

describe('retry flow (FAILED → PROCESSING)', () => {
  it('should allow a second beginAttempt() after failure', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();

    const txId2 = uuidv4();
    payment.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    expect(payment.status).toBe(PaymentStatus.PROCESSING);
    expect(payment.currentTransaction!.id).toBe(txId2);
  });

  it('should have two transactions after one retry', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();

    payment.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    expect(payment.attemptCount).toBe(2);
    expect(payment.transactions).toHaveLength(2);
  });

  it('second attempt event should have attemptNumber = 2', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();

    const txId2 = uuidv4();
    payment.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    const events = payment.pullDomainEvents();
    expect((events[0] as PaymentAttemptStarted).attemptNumber).toBe(2);
  });

  it('first (failed) transaction should remain for audit after retry', () => {
    const { payment, txId: txId1 } = paymentInProcessing();
    payment.recordFailure(txId1, 'first fail', CID);
    payment.pullDomainEvents();

    payment.beginAttempt(uuidv4(), PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    const firstTx = payment.transactions.find((t) => t.id === txId1)!;
    expect(firstTx.status).toBe(PaymentTransactionStatus.FAILED);
    expect(firstTx.failureReason).toBe('first fail');
  });

  it('should succeed after retry', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();

    const txId2 = uuidv4();
    payment.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    payment.pullDomainEvents();
    payment.recordSuccess(txId2, CID);

    expect(payment.status).toBe(PaymentStatus.SUCCEEDED);
    expect(payment.isTerminal).toBe(true);
    expect(payment.transactions).toHaveLength(2);
  });
});

// ─── isTerminal ───────────────────────────────────────────────────────────────

describe('isTerminal', () => {
  it('should be false in PENDING', () => {
    expect(makePayment().isTerminal).toBe(false);
  });

  it('should be false in PROCESSING', () => {
    const { payment } = paymentInProcessing();
    expect(payment.isTerminal).toBe(false);
  });

  it('should be false in FAILED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    expect(payment.isTerminal).toBe(false);
  });

  it('should be true in SUCCEEDED', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    expect(payment.isTerminal).toBe(true);
  });

  it('should be true in CANCELLED', () => {
    const p = makePayment();
    p.cancel('reason', CID);
    expect(p.isTerminal).toBe(true);
  });
});

// ─── Snapshot round-trip ──────────────────────────────────────────────────────

describe('snapshot round-trip', () => {
  it('should reconstitute PENDING state', () => {
    const p = makePayment({ amount: 12_345 });
    p.pullDomainEvents();
    const r = PaymentRequest.reconstitute(p.toSnapshot());

    expect(r.status).toBe(PaymentStatus.PENDING);
    expect(r.tradeId).toBe(TRADE);
    expect(r.payerId).toBe(PAYER);
    expect(r.amount).toBe(12_345);
    expect(r.transactions).toHaveLength(0);
  });

  it('should reconstitute PROCESSING state with one transaction', () => {
    const { payment } = paymentInProcessing();
    const r = PaymentRequest.reconstitute(payment.toSnapshot());
    expect(r.status).toBe(PaymentStatus.PROCESSING);
    expect(r.transactions).toHaveLength(1);
    expect(r.currentTransaction).not.toBeNull();
  });

  it('should reconstitute SUCCEEDED state', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    const r = PaymentRequest.reconstitute(payment.toSnapshot());
    expect(r.status).toBe(PaymentStatus.SUCCEEDED);
    expect(r.isTerminal).toBe(true);
  });

  it('should reconstitute FAILED state with failureReason', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'wallet frozen', CID);
    const r = PaymentRequest.reconstitute(payment.toSnapshot());
    expect(r.status).toBe(PaymentStatus.FAILED);
    expect(r.failureReason).toBe('wallet frozen');
  });

  it('should reconstitute full retry history (2 transactions)', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordFailure(txId, 'reason', CID);
    payment.pullDomainEvents();
    const txId2 = uuidv4();
    payment.beginAttempt(txId2, PaymentMethod.MILEAGE, 50_000, 'KRW', CID);
    payment.recordSuccess(txId2, CID);

    const r = PaymentRequest.reconstitute(payment.toSnapshot());
    expect(r.transactions).toHaveLength(2);
    expect(r.status).toBe(PaymentStatus.SUCCEEDED);
  });

  it('should not emit domain events on reconstitute', () => {
    const { payment, txId } = paymentInProcessing();
    payment.recordSuccess(txId, CID);
    const r = PaymentRequest.reconstitute(payment.toSnapshot());
    expect(r.pullDomainEvents()).toHaveLength(0);
  });
});
