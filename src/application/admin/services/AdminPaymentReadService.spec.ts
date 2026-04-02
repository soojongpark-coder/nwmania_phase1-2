/**
 * AdminPaymentReadService — unit tests.
 *
 * ─── Test doubles ─────────────────────────────────────────────────────────────
 *
 *   IPaymentRequestRepository     → InMemoryPaymentRequestRepository
 *   IPaymentIdempotencyRepository → InMemoryPaymentIdempotencyRepository
 *   ILogger                       → jest-mocked child logger
 *
 * ─── Coverage catalogue ───────────────────────────────────────────────────────
 *
 *   getPaymentById          — happy path (all statuses), DTO field correctness,
 *                             transaction mapping, not-found, logging
 *   getPaymentStatusHistory — PENDING only, single attempt, retry with failure,
 *                             cancelled from PENDING, cancelled from PROCESSING,
 *                             event ordering, not-found, logging
 *   getIdempotencyStatus    — PROCESSING / COMPLETED / FAILED statuses,
 *                             hasPayload flag, timestamps, not-found /
 *                             expired key, logging
 */

import { jest } from '@jest/globals';
import { v4 as uuidv4 }                         from 'uuid';
import { AdminPaymentReadService }               from './AdminPaymentReadService';
import { InMemoryPaymentRequestRepository }      from '../../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryPaymentIdempotencyRepository }  from '../../../domains/payment/infrastructure/persistence/InMemoryPaymentIdempotencyRepository';
import { ILogger }                               from '../../../infrastructure/logging/Logger';
import { PaymentRequest }                        from '../../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentMethod }                         from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus }                         from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentTransactionStatus }              from '../../../domains/payment/domain/enums/PaymentTransactionStatus.enum';
import { IdempotencyRecord }                     from '../../../domains/payment/domain/idempotency/IdempotencyRecord';
import { NotFoundException }                     from '../../../shared/domain/exceptions/ApplicationException';

// ─── Constants ────────────────────────────────────────────────────────────────

const UNKNOWN_PAYMENT_ID   = '00000000-0000-4000-8000-000000000001';
const UNKNOWN_IDEMPOTENCY  = 'unknown-idempotency-key-that-does-not-exist';
const TRADE_ID             = '00000000-0000-4000-8000-000000000002';
const PAYER_ID             = 'usr_buyer';
const CORR                 = 'corr-test';
const AMOUNT               = 50_000;
const CURRENCY             = 'KRW';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Create a fresh PENDING PaymentRequest. */
function makePayment(overrides: Partial<{
  tradeId:       string;
  payerId:       string;
  amount:        number;
  paymentMethod: PaymentMethod;
}> = {}): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       overrides.tradeId       ?? TRADE_ID,
    payerId:       overrides.payerId       ?? PAYER_ID,
    amount:        overrides.amount        ?? AMOUNT,
    currency:      CURRENCY,
    paymentMethod: overrides.paymentMethod ?? PaymentMethod.MILEAGE,
    correlationId: CORR,
  });
}

/**
 * Advance a PENDING payment to PROCESSING (one attempt in-flight).
 * Mutates in place — call after `paymentRepo.seed()`.
 */
function startAttempt(payment: PaymentRequest, txId = uuidv4()): string {
  payment.beginAttempt(txId, PaymentMethod.MILEAGE, AMOUNT, CURRENCY, CORR);
  return txId;
}

/**
 * Build a valid IdempotencyRecord for seeding the idempotency repo.
 */
function makeIdempotencyRecord(
  overrides: Partial<IdempotencyRecord> & { key: string; paymentId: string },
): IdempotencyRecord {
  const now = new Date();
  return {
    key:           overrides.key,
    paymentId:     overrides.paymentId,
    status:        overrides.status        ?? 'PROCESSING',
    cachedPayload: overrides.cachedPayload ?? null,
    createdAt:     overrides.createdAt     ?? now,
    processedAt:   overrides.processedAt   ?? null,
    expiresAt:     overrides.expiresAt     ?? new Date(now.getTime() + 24 * 60 * 60 * 1_000),
  };
}

/** Create a jest-mocked ILogger whose child() returns itself. */
function makeLogger(): jest.Mocked<ILogger> {
  const log: jest.Mocked<ILogger> = {
    trace: jest.fn(),
    debug: jest.fn(),
    info:  jest.fn(),
    warn:  jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: jest.fn(),
  };
  log.child.mockReturnValue(log);
  return log;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let paymentRepo:     InMemoryPaymentRequestRepository;
let idempotencyRepo: InMemoryPaymentIdempotencyRepository;
let logger:          jest.Mocked<ILogger>;
let service:         AdminPaymentReadService;

beforeEach(() => {
  paymentRepo     = new InMemoryPaymentRequestRepository();
  idempotencyRepo = new InMemoryPaymentIdempotencyRepository();
  logger          = makeLogger();
  service         = new AdminPaymentReadService(paymentRepo, idempotencyRepo, logger);
});

// ═════════════════════════════════════════════════════════════════════════════
// getPaymentById
// ═════════════════════════════════════════════════════════════════════════════

describe('getPaymentById', () => {

  // ─── Happy path — scalar fields ───────────────────────────────────────────

  describe('happy path — scalar fields', () => {
    it('returns a success result for an existing payment', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct paymentId', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.paymentId).toBe(payment.id.value);
    });

    it('returns the correct tradeId and payerId', async () => {
      const payment = makePayment({ tradeId: TRADE_ID, payerId: PAYER_ID });
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.tradeId).toBe(TRADE_ID);
      expect(result.value.payerId).toBe(PAYER_ID);
    });

    it('returns the correct amount, currency, and paymentMethod', async () => {
      const payment = makePayment({ amount: 10_000, paymentMethod: PaymentMethod.MILEAGE });
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.amount).toBe(10_000);
      expect(result.value.currency).toBe(CURRENCY);
      expect(result.value.paymentMethod).toBe(PaymentMethod.MILEAGE);
    });

    it('returns PENDING status and isTerminal=false for a fresh payment', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.status).toBe(PaymentStatus.PENDING);
      expect(result.value.isTerminal).toBe(false);
    });

    it('returns isTerminal=true for a SUCCEEDED payment', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.status).toBe(PaymentStatus.SUCCEEDED);
      expect(result.value.isTerminal).toBe(true);
    });

    it('returns isTerminal=true for a CANCELLED payment', async () => {
      const payment = makePayment();
      payment.cancel('test cancel', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.status).toBe(PaymentStatus.CANCELLED);
      expect(result.value.isTerminal).toBe(true);
    });

    it('returns isTerminal=false for a FAILED payment', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordFailure(txId, 'insufficient mileage', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.status).toBe(PaymentStatus.FAILED);
      expect(result.value.isTerminal).toBe(false);
    });

    it('returns failureReason when status is FAILED', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordFailure(txId, 'insufficient mileage', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.failureReason).toBe('insufficient mileage');
    });

    it('returns failureReason as null when status is PENDING', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.failureReason).toBeNull();
    });

    it('returns attemptCount=0 for a PENDING payment with no transactions', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.attemptCount).toBe(0);
      expect(result.value.transactions).toHaveLength(0);
    });

    it('returns attemptCount=2 after a retry', async () => {
      const payment = makePayment();
      const tx1     = startAttempt(payment);
      payment.recordFailure(tx1, 'declined', CORR);
      const tx2     = startAttempt(payment);
      payment.recordSuccess(tx2, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.attemptCount).toBe(2);
      expect(result.value.transactions).toHaveLength(2);
    });

    it('returns currentTransactionId=null for a PENDING payment', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.currentTransactionId).toBeNull();
    });

    it('returns currentTransactionId when a transaction is active', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.currentTransactionId).toBe(txId);
    });

    it('returns currentTransactionId=null after SUCCEEDED', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.currentTransactionId).toBeNull();
    });

    it('returns createdAt and updatedAt as valid ISO 8601 strings', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(() => new Date(result.value.createdAt)).not.toThrow();
    });
  });

  // ─── Happy path — transaction mapping ────────────────────────────────────

  describe('happy path — transaction mapping', () => {
    it('returns transactions ordered oldest-first', async () => {
      const payment = makePayment();
      const tx1     = startAttempt(payment);
      payment.recordFailure(tx1, 'declined', CORR);
      const tx2     = startAttempt(payment);
      payment.recordSuccess(tx2, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      const txs    = result.value.transactions;
      expect(txs[0].transactionId).toBe(tx1);
      expect(txs[1].transactionId).toBe(tx2);
    });

    it('maps MILEAGE transaction status correctly', async () => {
      const payment = makePayment({ paymentMethod: PaymentMethod.MILEAGE });
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      const tx     = result.value.transactions[0];

      expect(tx.channel).toBe(PaymentMethod.MILEAGE);
      expect(tx.status).toBe(PaymentTransactionStatus.SUCCEEDED);
      expect(tx.succeededAt).not.toBeNull();
      expect(() => new Date(tx.succeededAt!)).not.toThrow();
      expect(tx.failedAt).toBeNull();
      expect(tx.cancelledAt).toBeNull();
      expect(tx.submittedAt).toBeNull();
    });

    it('maps a FAILED transaction with failureReason and failedAt', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordFailure(txId, 'wallet frozen', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      const tx     = result.value.transactions[0];

      expect(tx.status).toBe(PaymentTransactionStatus.FAILED);
      expect(tx.failureReason).toBe('wallet frozen');
      expect(tx.failedAt).not.toBeNull();
      expect(tx.succeededAt).toBeNull();
    });

    it('maps pgReference and amount correctly', async () => {
      const payment = makePayment({ amount: 25_000 });
      const txId    = startAttempt(payment, uuidv4());
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      const tx     = result.value.transactions[0];

      expect(tx.amount).toBe(AMOUNT); // amount is from the payment, not overridden
      expect(tx.pgReference).toBeNull(); // MILEAGE — no PG reference
    });

    it('returns transaction createdAt as ISO 8601 string', async () => {
      const payment = makePayment();
      startAttempt(payment);
      paymentRepo.seed(payment);

      const result = await service.getPaymentById(payment.id.value);
      const tx     = result.value.transactions[0];

      expect(tx.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(() => new Date(tx.createdAt)).not.toThrow();
    });
  });

  // ─── Not found ───────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown payment id', async () => {
      const result = await service.getPaymentById(UNKNOWN_PAYMENT_ID);
      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown payment id', async () => {
      const result = await service.getPaymentById(UNKNOWN_PAYMENT_ID);
      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await service.getPaymentById(UNKNOWN_PAYMENT_ID);
      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the paymentId in the error message', async () => {
      const result = await service.getPaymentById(UNKNOWN_PAYMENT_ID);
      expect(result.error.message).toContain(UNKNOWN_PAYMENT_ID);
    });
  });

  // ─── Logging ──────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with service, method, and paymentId context', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentById(payment.id.value);

      expect(logger.child).toHaveBeenCalledWith(expect.objectContaining({
        service:   'AdminPaymentReadService',
        method:    'getPaymentById',
        paymentId: payment.id.value,
      }));
    });

    it('logs debug on entry', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentById(payment.id.value);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentById(payment.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when payment is not found', async () => {
      await service.getPaymentById(UNKNOWN_PAYMENT_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getPaymentStatusHistory
// ═════════════════════════════════════════════════════════════════════════════

describe('getPaymentStatusHistory', () => {

  // ─── Happy path — PENDING only ───────────────────────────────────────────

  describe('PENDING payment — no attempts', () => {
    it('returns a success result', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      expect(result.isSuccess).toBe(true);
    });

    it('returns exactly one event (PENDING at createdAt)', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      expect(result.value.eventCount).toBe(1);
      expect(result.value.events).toHaveLength(1);
    });

    it('the single event is PENDING with no transactionId', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const event  = result.value.events[0];

      expect(event.status).toBe(PaymentStatus.PENDING);
      expect(event.transactionId).toBeNull();
      expect(event.note).toBeNull();
    });

    it('PENDING transitionedAt matches createdAt', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      const result       = await service.getPaymentStatusHistory(payment.id.value);
      const pendingEvent = result.value.events[0];

      expect(pendingEvent.transitionedAt).toBe(payment.createdAt.toISOString());
    });
  });

  // ─── Happy path — single successful attempt ───────────────────────────────

  describe('single successful attempt', () => {
    it('returns 3 events: PENDING → PROCESSING → SUCCEEDED', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const events = result.value.events;

      expect(events).toHaveLength(3);
      expect(events[0].status).toBe(PaymentStatus.PENDING);
      expect(events[1].status).toBe(PaymentStatus.PROCESSING);
      expect(events[2].status).toBe(PaymentStatus.SUCCEEDED);
    });

    it('PROCESSING and SUCCEEDED events carry the transactionId', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const events = result.value.events;

      expect(events[1].transactionId).toBe(txId);
      expect(events[2].transactionId).toBe(txId);
    });

    it('events are ordered chronologically', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordSuccess(txId, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const times  = result.value.events.map((e) => e.transitionedAt);

      for (let i = 1; i < times.length; i++) {
        expect(times[i] >= times[i - 1]).toBe(true);
      }
    });
  });

  // ─── Happy path — single failed attempt ──────────────────────────────────

  describe('single failed attempt', () => {
    it('returns 3 events: PENDING → PROCESSING → FAILED', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordFailure(txId, 'insufficient mileage', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const events = result.value.events;

      expect(events).toHaveLength(3);
      expect(events[2].status).toBe(PaymentStatus.FAILED);
    });

    it('FAILED event carries the failure reason as note', async () => {
      const payment = makePayment();
      const txId    = startAttempt(payment);
      payment.recordFailure(txId, 'wallet frozen', CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      const failed = result.value.events.find((e) => e.status === PaymentStatus.FAILED);

      expect(failed?.note).toBe('wallet frozen');
    });
  });

  // ─── Happy path — retry sequence ─────────────────────────────────────────

  describe('retry: fail then succeed', () => {
    it('returns 5 events: PENDING → PROCESSING → FAILED → PROCESSING → SUCCEEDED', async () => {
      const payment = makePayment();
      const tx1     = startAttempt(payment);
      payment.recordFailure(tx1, 'declined', CORR);
      const tx2     = startAttempt(payment);
      payment.recordSuccess(tx2, CORR);
      paymentRepo.seed(payment);

      const result   = await service.getPaymentStatusHistory(payment.id.value);
      const statuses = result.value.events.map((e) => e.status);

      expect(result.value.eventCount).toBe(5);
      expect(statuses).toEqual([
        PaymentStatus.PENDING,
        PaymentStatus.PROCESSING,
        PaymentStatus.FAILED,
        PaymentStatus.PROCESSING,
        PaymentStatus.SUCCEEDED,
      ]);
    });

    it('each PROCESSING event carries its own transactionId', async () => {
      const payment = makePayment();
      const tx1     = startAttempt(payment);
      payment.recordFailure(tx1, 'declined', CORR);
      const tx2     = startAttempt(payment);
      payment.recordSuccess(tx2, CORR);
      paymentRepo.seed(payment);

      const result      = await service.getPaymentStatusHistory(payment.id.value);
      const processing  = result.value.events.filter(
        (e) => e.status === PaymentStatus.PROCESSING,
      );

      expect(processing[0].transactionId).toBe(tx1);
      expect(processing[1].transactionId).toBe(tx2);
    });

    it('eventCount always equals events.length', async () => {
      const payment = makePayment();
      const tx1     = startAttempt(payment);
      payment.recordFailure(tx1, 'err', CORR);
      const tx2     = startAttempt(payment);
      payment.recordSuccess(tx2, CORR);
      paymentRepo.seed(payment);

      const result = await service.getPaymentStatusHistory(payment.id.value);
      expect(result.value.eventCount).toBe(result.value.events.length);
    });
  });

  // ─── Happy path — cancellation scenarios ─────────────────────────────────

  describe('cancelled from PENDING (no transactions)', () => {
    it('returns 2 events: PENDING → CANCELLED', async () => {
      const payment = makePayment();
      payment.cancel('buyer withdrew', CORR);
      paymentRepo.seed(payment);

      const result   = await service.getPaymentStatusHistory(payment.id.value);
      const statuses = result.value.events.map((e) => e.status);

      expect(statuses).toEqual([PaymentStatus.PENDING, PaymentStatus.CANCELLED]);
    });

    it('CANCELLED event has no transactionId when cancelled from PENDING', async () => {
      const payment = makePayment();
      payment.cancel('buyer withdrew', CORR);
      paymentRepo.seed(payment);

      const result    = await service.getPaymentStatusHistory(payment.id.value);
      const cancelled = result.value.events.find(
        (e) => e.status === PaymentStatus.CANCELLED,
      );

      expect(cancelled?.transactionId).toBeNull();
    });
  });

  describe('cancelled from PROCESSING', () => {
    it('returns 3 events: PENDING → PROCESSING → CANCELLED', async () => {
      const payment = makePayment();
      startAttempt(payment);
      payment.cancel('admin override', CORR);
      paymentRepo.seed(payment);

      const result   = await service.getPaymentStatusHistory(payment.id.value);
      const statuses = result.value.events.map((e) => e.status);

      expect(statuses).toEqual([
        PaymentStatus.PENDING,
        PaymentStatus.PROCESSING,
        PaymentStatus.CANCELLED,
      ]);
    });
  });

  // ─── Not found ───────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown payment id', async () => {
      const result = await service.getPaymentStatusHistory(UNKNOWN_PAYMENT_ID);
      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException', async () => {
      const result = await service.getPaymentStatusHistory(UNKNOWN_PAYMENT_ID);
      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('includes the paymentId in the error message', async () => {
      const result = await service.getPaymentStatusHistory(UNKNOWN_PAYMENT_ID);
      expect(result.error.message).toContain(UNKNOWN_PAYMENT_ID);
    });
  });

  // ─── Logging ──────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with the correct method binding', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentStatusHistory(payment.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'getPaymentStatusHistory' }),
      );
    });

    it('logs debug on entry', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentStatusHistory(payment.id.value);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const payment = makePayment();
      paymentRepo.seed(payment);

      await service.getPaymentStatusHistory(payment.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when payment is not found', async () => {
      await service.getPaymentStatusHistory(UNKNOWN_PAYMENT_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getIdempotencyStatus
// ═════════════════════════════════════════════════════════════════════════════

describe('getIdempotencyStatus', () => {
  const KEY        = 'idem-key-abc-123';
  const PAYMENT_ID = '11111111-0000-4000-8000-000000000001';

  // ─── Happy path — PROCESSING ─────────────────────────────────────────────

  describe('PROCESSING record', () => {
    it('returns a success result', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct key and paymentId', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.key).toBe(KEY);
      expect(result.value.paymentId).toBe(PAYMENT_ID);
    });

    it('returns status PROCESSING', async () => {
      await idempotencyRepo.save(
        makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID, status: 'PROCESSING' }),
      );

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.status).toBe('PROCESSING');
    });

    it('returns hasPayload=false for a PROCESSING record', async () => {
      await idempotencyRepo.save(
        makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID, status: 'PROCESSING', cachedPayload: null }),
      );

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.hasPayload).toBe(false);
    });

    it('returns processedAt=null while PROCESSING', async () => {
      await idempotencyRepo.save(
        makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID, processedAt: null }),
      );

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.processedAt).toBeNull();
    });
  });

  // ─── Happy path — COMPLETED ───────────────────────────────────────────────

  describe('COMPLETED record', () => {
    it('returns status COMPLETED', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({
        key:           KEY,
        paymentId:     PAYMENT_ID,
        status:        'COMPLETED',
        cachedPayload: JSON.stringify({ paymentId: PAYMENT_ID }),
        processedAt:   new Date(),
      }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.status).toBe('COMPLETED');
    });

    it('returns hasPayload=true when cachedPayload is set', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({
        key:           KEY,
        paymentId:     PAYMENT_ID,
        status:        'COMPLETED',
        cachedPayload: '{"result":"ok"}',
        processedAt:   new Date(),
      }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.hasPayload).toBe(true);
    });

    it('returns processedAt as an ISO 8601 string', async () => {
      const processedAt = new Date('2025-01-15T10:00:00.000Z');
      await idempotencyRepo.save(makeIdempotencyRecord({
        key: KEY, paymentId: PAYMENT_ID,
        status: 'COMPLETED', cachedPayload: '{}', processedAt,
      }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.processedAt).toBe(processedAt.toISOString());
    });
  });

  // ─── Happy path — FAILED ──────────────────────────────────────────────────

  describe('FAILED record', () => {
    it('returns status FAILED', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({
        key: KEY, paymentId: PAYMENT_ID,
        status: 'FAILED', processedAt: new Date(),
      }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.status).toBe('FAILED');
    });

    it('returns hasPayload=false for a FAILED record', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({
        key: KEY, paymentId: PAYMENT_ID,
        status: 'FAILED', cachedPayload: null,
      }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.hasPayload).toBe(false);
    });
  });

  // ─── Happy path — timestamp fields ───────────────────────────────────────

  describe('timestamp fields', () => {
    it('returns createdAt as a valid ISO 8601 string', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(() => new Date(result.value.createdAt)).not.toThrow();
    });

    it('returns expiresAt as a valid ISO 8601 string', async () => {
      const expiresAt = new Date(Date.now() + 60_000);
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID, expiresAt }));

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.value.expiresAt).toBe(expiresAt.toISOString());
    });
  });

  // ─── Not found / expired ─────────────────────────────────────────────────

  describe('not found or expired', () => {
    it('returns a failure result for an unknown key', async () => {
      const result = await service.getIdempotencyStatus(UNKNOWN_IDEMPOTENCY);
      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown key', async () => {
      const result = await service.getIdempotencyStatus(UNKNOWN_IDEMPOTENCY);
      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await service.getIdempotencyStatus(UNKNOWN_IDEMPOTENCY);
      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the idempotency key in the error message', async () => {
      const result = await service.getIdempotencyStatus(UNKNOWN_IDEMPOTENCY);
      expect(result.error.message).toContain(UNKNOWN_IDEMPOTENCY);
    });

    it('returns not-found for an expired key (treated as absent by the repo)', async () => {
      const expiredRecord = makeIdempotencyRecord({
        key:       KEY,
        paymentId: PAYMENT_ID,
        expiresAt: new Date(Date.now() - 1_000), // expired 1 second ago
      });
      await idempotencyRepo.save(expiredRecord);

      const result = await service.getIdempotencyStatus(KEY);
      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(NotFoundException);
    });
  });

  // ─── Logging ──────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with idempotencyKey context (not paymentId)', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      await service.getIdempotencyStatus(KEY);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({
          service:        'AdminPaymentReadService',
          method:         'getIdempotencyStatus',
          idempotencyKey: KEY,
        }),
      );
    });

    it('child logger binding does NOT include paymentId', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      await service.getIdempotencyStatus(KEY);

      const binding = (logger.child as jest.Mock).mock.calls[0][0] as Record<string, unknown>;
      expect(binding['paymentId']).toBeUndefined();
    });

    it('logs debug on entry', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      await service.getIdempotencyStatus(KEY);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      await idempotencyRepo.save(makeIdempotencyRecord({ key: KEY, paymentId: PAYMENT_ID }));

      await service.getIdempotencyStatus(KEY);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when key is not found or expired', async () => {
      await service.getIdempotencyStatus(UNKNOWN_IDEMPOTENCY);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});
