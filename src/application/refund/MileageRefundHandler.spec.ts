import { MileageRefundHandler } from './MileageRefundHandler';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus } from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { WalletAccount } from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money } from '../../domains/wallet/domain/value-objects/Money.vo';

// ─── Factories ────────────────────────────────────────────────────────────────

function makeMileagePayment(tradeId = 'trade-001'): PaymentRequest {
  return PaymentRequest.create({
    tradeId,
    payerId:       'buyer-001',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.MILEAGE,
    correlationId: 'corr-001',
  });
}

async function seedActiveReservation(
  walletRepo:     InMemoryWalletRepository,
  reserveUseCase: ReserveWalletAmountUseCase,
  tradeId:        string,
  amount          = 50_000,
  currency        = 'KRW',
): Promise<{ walletId: string; reservationId: string }> {
  const wallet = WalletAccount.open({ userId: 'buyer-001', currency, correlationId: 'seed' });
  wallet.credit(
    Money.of(amount, currency),
    { referenceId: 'deposit', referenceType: 'deposit' },
    'seed',
  );
  await walletRepo.save(wallet);

  const result = await reserveUseCase.execute({
    walletId:      wallet.id.value,
    amount,
    currency,
    referenceId:   tradeId,
    referenceType: 'trade',
    correlationId: 'seed',
  });

  if (result.isFailure) {
    throw new Error(`Test seed failed: ${result.error.message}`);
  }

  return { walletId: wallet.id.value, reservationId: result.value.reservationId };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('MileageRefundHandler', () => {
  let walletRepo:     InMemoryWalletRepository;
  let releaseUseCase: ReleaseReservedWalletAmountUseCase;
  let reserveUseCase: ReserveWalletAmountUseCase;
  let handler:        MileageRefundHandler;

  beforeEach(() => {
    walletRepo     = new InMemoryWalletRepository();
    releaseUseCase = new ReleaseReservedWalletAmountUseCase(walletRepo);
    reserveUseCase = new ReserveWalletAmountUseCase(walletRepo);
    handler        = new MileageRefundHandler(releaseUseCase);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Contract
  // ═══════════════════════════════════════════════════════════════════════════

  it('supportedMethod is MILEAGE', () => {
    expect(handler.supportedMethod).toBe(PaymentMethod.MILEAGE);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // REFUNDED — active reservation released
  // ═══════════════════════════════════════════════════════════════════════════

  describe('REFUNDED — active reservation exists', () => {
    it('returns REFUNDED status when reservation is ACTIVE', async () => {
      const payment = makeMileagePayment('trade-001');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-001',
      );

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        walletId,
        reservationId,
      });

      expect(result.status).toBe('REFUNDED');
    });

    it('REFUNDED result carries correct amount and currency', async () => {
      const payment = makeMileagePayment('trade-002');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-002', 75_000, 'KRW',
      );

      const result = await handler.execute({
        payment, correlationId: 'corr-001', walletId, reservationId,
      });

      if (result.status !== 'REFUNDED') throw new Error('Expected REFUNDED');
      expect(result.amount).toBe(75_000);
      expect(result.currency).toBe('KRW');
    });

    it('REFUNDED result uses reservationId as reference', async () => {
      const payment = makeMileagePayment('trade-003');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-003',
      );

      const result = await handler.execute({
        payment, correlationId: 'corr-001', walletId, reservationId,
      });

      if (result.status !== 'REFUNDED') throw new Error('Expected REFUNDED');
      expect(result.reference).toBe(reservationId);
    });

    it('REFUNDED result has a valid ISO 8601 refundedAt timestamp', async () => {
      const payment = makeMileagePayment('trade-004');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-004',
      );

      const result = await handler.execute({
        payment, correlationId: 'corr-001', walletId, reservationId,
      });

      if (result.status !== 'REFUNDED') throw new Error('Expected REFUNDED');
      expect(new Date(result.refundedAt).toISOString()).toBe(result.refundedAt);
    });

    it('wallet available balance is restored after release', async () => {
      const payment = makeMileagePayment('trade-005');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-005', 50_000,
      );

      // Pre-release: available balance is 0 (all funds reserved)
      const { WalletId } = await import('../../domains/wallet/domain/value-objects/WalletId.vo');
      const walletBefore = await walletRepo.findById(WalletId.from(walletId));
      const availBefore  = walletBefore!.balance.available.amount;

      await handler.execute({ payment, correlationId: 'corr-001', walletId, reservationId });

      const walletAfter = await walletRepo.findById(WalletId.from(walletId));
      expect(walletAfter!.balance.available.amount).toBe(availBefore + 50_000);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SKIPPED — wallet IDs not provided
  // ═══════════════════════════════════════════════════════════════════════════

  describe('SKIPPED — wallet IDs not provided', () => {
    it('returns SKIPPED when walletId is absent', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        // walletId omitted
        reservationId: '00000000-0000-4000-a000-000000000001',
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('returns SKIPPED when reservationId is absent', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        walletId:      '00000000-0000-4000-a000-000000000001',
        // reservationId omitted
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('returns SKIPPED when both IDs are absent', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('SKIPPED reason mentions Phase 2 auto-derivation', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({ payment, correlationId: 'corr-001' });

      if (result.status !== 'SKIPPED') throw new Error('Expected SKIPPED');
      expect(result.reason).toContain('Phase 2');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SKIPPED — release failed (reservation not active)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('SKIPPED — reservation not active or not found', () => {
    it('returns SKIPPED when wallet does not exist', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        walletId:      '00000000-0000-4000-a000-000000000099',
        reservationId: '00000000-0000-4000-a000-000000000099',
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('returns SKIPPED when reservation does not exist on the wallet', async () => {
      const payment = makeMileagePayment();
      const wallet = WalletAccount.open({ userId: 'buyer-001', currency: 'KRW', correlationId: 'seed' });
      await walletRepo.save(wallet);

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        walletId:      wallet.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('returns SKIPPED when reservation is already RELEASED (idempotency)', async () => {
      const payment = makeMileagePayment('trade-006');
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, 'trade-006',
      );

      // Release it once
      await releaseUseCase.execute({ walletId, reservationId, correlationId: 'seed' });

      // Second release attempt → SKIPPED (not double-refund)
      const result = await handler.execute({
        payment, correlationId: 'corr-001', walletId, reservationId,
      });

      expect(result.status).toBe('SKIPPED');
    });

    it('SKIPPED result includes a non-empty reason string', async () => {
      const payment = makeMileagePayment();

      const result = await handler.execute({
        payment,
        correlationId: 'corr-001',
        walletId:      '00000000-0000-4000-a000-000000000099',
        reservationId: '00000000-0000-4000-a000-000000000099',
      });

      if (result.status !== 'SKIPPED') throw new Error('Expected SKIPPED');
      expect(typeof result.reason).toBe('string');
      expect(result.reason.length).toBeGreaterThan(0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Does NOT throw for expected domain failures
  // ═══════════════════════════════════════════════════════════════════════════

  describe('never throws for expected domain failures', () => {
    it('returns SKIPPED instead of throwing when wallet not found', async () => {
      const payment = makeMileagePayment();

      await expect(
        handler.execute({
          payment,
          correlationId: 'corr-001',
          walletId:      '00000000-0000-4000-a000-000000000099',
          reservationId: '00000000-0000-4000-a000-000000000099',
        }),
      ).resolves.toMatchObject({ status: 'SKIPPED' });
    });
  });
});
