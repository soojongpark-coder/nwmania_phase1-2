import { AdminTriggerPaymentRetryUseCase, AdminTriggerPaymentRetryCommand } from './AdminTriggerPaymentRetryUseCase';
import { InMemoryPaymentRequestRepository } from '../../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { PaymentRequest } from '../../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentStatus }  from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }  from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { NotFoundException }          from '../../../shared/domain/exceptions/ApplicationException';
import { EntityNotOperableException } from '../../../shared/domain/exceptions/DomainException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CORR = 'corr-admin-retry';

function makePayment(): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       'trade-retry',
    payerId:       'buyer-1',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.MILEAGE,
    correlationId: 'seed',
  });
}

function startAttempt(payment: PaymentRequest, txId = 'tx-001'): void {
  payment.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', CORR);
}

function makeCmd(
  paymentId: string,
  overrides: Partial<AdminTriggerPaymentRetryCommand> = {},
): AdminTriggerPaymentRetryCommand {
  return {
    paymentId,
    adminId:       'admin-007',
    correlationId: CORR,
    ...overrides,
  };
}

// Valid UUIDs that will never be seeded into the repository.
const GHOST_PAYMENT_ID_1 = 'eeffaabb-ccdd-4011-8899-eeffaabb0001';
const GHOST_PAYMENT_ID_2 = 'eeffaabb-ccdd-4011-8899-eeffaabb0002';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AdminTriggerPaymentRetryUseCase', () => {
  let repo:    InMemoryPaymentRequestRepository;
  let useCase: AdminTriggerPaymentRetryUseCase;

  beforeEach(() => {
    repo    = new InMemoryPaymentRequestRepository();
    useCase = new AdminTriggerPaymentRetryUseCase(repo);
  });

  // ─── Happy path: FAILED payment ──────────────────────────────────────────────

  describe('FAILED payment — retry is valid', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      startAttempt(payment);
      payment.recordFailure('tx-001', 'Insufficient balance', CORR);
      repo.seed(payment);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct paymentId', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.paymentId).toBe(payment.id.value);
    });

    it('returns currentStatus = FAILED', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.currentStatus).toBe(PaymentStatus.FAILED);
    });

    it('returns a non-empty acknowledgment message', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(typeof result.value.message).toBe('string');
      expect(result.value.message.length).toBeGreaterThan(0);
    });

    it('message mentions deferred execution', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.message.toLowerCase()).toContain('defer');
    });

    it('does NOT mutate the payment aggregate (status remains FAILED)', async () => {
      await useCase.execute(makeCmd(payment.id.value));
      const persisted = await repo.findById(payment.id);
      expect(persisted?.status).toBe(PaymentStatus.FAILED);
    });
  });

  // ─── Guard: PENDING payment ──────────────────────────────────────────────────

  describe('PENDING payment — no failed attempt to retry', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      repo.seed(payment);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns EntityNotOperableException', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error).toBeInstanceOf(EntityNotOperableException);
    });

    it('returns httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect((result.error as EntityNotOperableException).httpStatus).toBe(422);
    });

    it('error message mentions PENDING status', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error.message).toContain('PENDING');
    });
  });

  // ─── Guard: PROCESSING payment ───────────────────────────────────────────────

  describe('PROCESSING payment — charge already in flight', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      startAttempt(payment);
      repo.seed(payment);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns EntityNotOperableException with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error).toBeInstanceOf(EntityNotOperableException);
      expect((result.error as EntityNotOperableException).httpStatus).toBe(422);
    });

    it('error message mentions PROCESSING status', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error.message).toContain('PROCESSING');
    });
  });

  // ─── Guard: SUCCEEDED payment ────────────────────────────────────────────────

  describe('SUCCEEDED payment — terminal, no retry needed', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      startAttempt(payment);
      payment.recordSuccess('tx-001', CORR);
      repo.seed(payment);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns EntityNotOperableException with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error).toBeInstanceOf(EntityNotOperableException);
      expect((result.error as EntityNotOperableException).httpStatus).toBe(422);
    });
  });

  // ─── Guard: CANCELLED payment ────────────────────────────────────────────────

  describe('CANCELLED payment — terminal, no retry meaningful', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      payment.cancel('cancelled by admin', CORR);
      repo.seed(payment);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns EntityNotOperableException with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.error).toBeInstanceOf(EntityNotOperableException);
      expect((result.error as EntityNotOperableException).httpStatus).toBe(422);
    });
  });

  // ─── Not found ────────────────────────────────────────────────────────────────

  describe('payment not found', () => {
    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(GHOST_PAYMENT_ID_1));
      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException', async () => {
      const result = await useCase.execute(makeCmd(GHOST_PAYMENT_ID_1));
      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await useCase.execute(makeCmd(GHOST_PAYMENT_ID_1));
      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the paymentId in the error message', async () => {
      const result = await useCase.execute(makeCmd(GHOST_PAYMENT_ID_2));
      expect(result.error.message).toContain(GHOST_PAYMENT_ID_2);
    });
  });

  // ─── Placeholder behaviour ───────────────────────────────────────────────────

  describe('placeholder — no aggregate mutation for any valid call', () => {
    it('does not save any changes to the repository', async () => {
      const payment = makePayment();
      startAttempt(payment);
      payment.recordFailure('tx-001', 'Network error', CORR);
      repo.seed(payment);

      const sizeBefore = repo.size;
      await useCase.execute(makeCmd(payment.id.value));
      expect(repo.size).toBe(sizeBefore);
    });
  });
});
