import { AdminCancelPaymentUseCase, AdminCancelPaymentCommand } from './AdminCancelPaymentUseCase';
import { InMemoryPaymentRequestRepository } from '../../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { PaymentRequest } from '../../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentStatus }  from '../../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentMethod }  from '../../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentId }      from '../../../domains/payment/domain/value-objects/PaymentId.vo';
import { NotFoundException } from '../../../shared/domain/exceptions/ApplicationException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CORR = 'corr-admin-pay-cancel';

function makePayment(overrides: {
  tradeId?:       string;
  payerId?:       string;
  amount?:        number;
  paymentMethod?: PaymentMethod;
} = {}): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       overrides.tradeId       ?? 'trade-abc',
    payerId:       overrides.payerId       ?? 'buyer-1',
    amount:        overrides.amount        ?? 50_000,
    currency:      'KRW',
    paymentMethod: overrides.paymentMethod ?? PaymentMethod.MILEAGE,
    correlationId: 'seed',
  });
}

/** Advance a payment to PROCESSING (starts an attempt). */
function startAttempt(payment: PaymentRequest, txId = 'tx-001'): void {
  payment.beginAttempt(txId, PaymentMethod.MILEAGE, 50_000, 'KRW', CORR);
}

function makeCmd(
  paymentId: string,
  overrides: Partial<AdminCancelPaymentCommand> = {},
): AdminCancelPaymentCommand {
  return {
    paymentId,
    reason:        'Admin-initiated payment cancellation',
    adminId:       'admin-007',
    correlationId: CORR,
    ...overrides,
  };
}

// Valid UUIDs that will never be seeded into the repository.
const GHOST_PAYMENT_ID_1 = 'ccddaabb-eeff-4011-8899-ccddaabb0001';
const GHOST_PAYMENT_ID_2 = 'ccddaabb-eeff-4011-8899-ccddaabb0002';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AdminCancelPaymentUseCase', () => {
  let repo:    InMemoryPaymentRequestRepository;
  let useCase: AdminCancelPaymentUseCase;

  beforeEach(() => {
    repo    = new InMemoryPaymentRequestRepository();
    useCase = new AdminCancelPaymentUseCase(repo);
  });

  // ─── Happy path: cancel from PENDING ────────────────────────────────────────

  describe('cancel from PENDING', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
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

    it('returns the correct tradeId', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.tradeId).toBe('trade-abc');
    });

    it('returns cancelledFromStatus = PENDING', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.cancelledFromStatus).toBe(PaymentStatus.PENDING);
    });

    it('returns the reason supplied in the command', async () => {
      const result = await useCase.execute(
        makeCmd(payment.id.value, { reason: 'Buyer requested refund' }),
      );
      expect(result.value.reason).toBe('Buyer requested refund');
    });

    it('returns cancelledAt as a valid ISO 8601 string', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(() => new Date(result.value.cancelledAt)).not.toThrow();
      expect(result.value.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('persists the payment in CANCELLED state', async () => {
      await useCase.execute(makeCmd(payment.id.value));
      const persisted = await repo.findById(payment.id);
      expect(persisted?.status).toBe(PaymentStatus.CANCELLED);
    });
  });

  // ─── Happy path: cancel from PROCESSING ──────────────────────────────────────

  describe('cancel from PROCESSING', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      startAttempt(payment);
      repo.seed(payment);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns cancelledFromStatus = PROCESSING', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.cancelledFromStatus).toBe(PaymentStatus.PROCESSING);
    });
  });

  // ─── Happy path: cancel from FAILED ──────────────────────────────────────────

  describe('cancel from FAILED', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      startAttempt(payment);
      payment.recordFailure('tx-001', 'Insufficient mileage', CORR);
      repo.seed(payment);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns cancelledFromStatus = FAILED', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.value.cancelledFromStatus).toBe(PaymentStatus.FAILED);
    });
  });

  // ─── Domain guard: already CANCELLED ────────────────────────────────────────

  describe('cancel from CANCELLED (already terminal)', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      payment.cancel('prior cancel', CORR);
      repo.seed(payment);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns a domain exception with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect((result.error as any).httpStatus).toBe(422);
    });
  });

  // ─── Domain guard: already SUCCEEDED ────────────────────────────────────────

  describe('cancel from SUCCEEDED (already terminal)', () => {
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

    it('returns a domain exception with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect((result.error as any).httpStatus).toBe(422);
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

  // ─── DTO shape ────────────────────────────────────────────────────────────────

  describe('result DTO shape', () => {
    let payment: PaymentRequest;

    beforeEach(() => {
      payment = makePayment();
      repo.seed(payment);
    });

    it('DTO has all required fields', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      const dto = result.value;
      expect(dto).toHaveProperty('paymentId');
      expect(dto).toHaveProperty('tradeId');
      expect(dto).toHaveProperty('cancelledFromStatus');
      expect(dto).toHaveProperty('reason');
      expect(dto).toHaveProperty('cancelledAt');
    });

    it('cancelledAt is a string, not a Date object', async () => {
      const result = await useCase.execute(makeCmd(payment.id.value));
      expect(typeof result.value.cancelledAt).toBe('string');
    });
  });
});
