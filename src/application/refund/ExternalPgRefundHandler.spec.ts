import { ExternalPgRefundHandler } from './ExternalPgRefundHandler';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeExternalPgPayment(): PaymentRequest {
  return PaymentRequest.create({
    tradeId:       'trade-001',
    payerId:       'buyer-001',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.EXTERNAL_PG,
    correlationId: 'corr-001',
  });
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('ExternalPgRefundHandler', () => {
  let handler: ExternalPgRefundHandler;

  beforeEach(() => {
    handler = new ExternalPgRefundHandler();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Contract
  // ═══════════════════════════════════════════════════════════════════════════

  it('supportedMethod is EXTERNAL_PG', () => {
    expect(handler.supportedMethod).toBe(PaymentMethod.EXTERNAL_PG);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Phase 1 stub behaviour
  // ═══════════════════════════════════════════════════════════════════════════

  describe('Phase 1 stub — always returns PROVIDER_PENDING', () => {
    it('returns PROVIDER_PENDING status', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'corr-001',
      });

      expect(result.status).toBe('PROVIDER_PENDING');
    });

    it('PROVIDER_PENDING result has a non-empty note string', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'corr-001',
      });

      if (result.status !== 'PROVIDER_PENDING') throw new Error('Expected PROVIDER_PENDING');
      expect(typeof result.note).toBe('string');
      expect(result.note.length).toBeGreaterThan(0);
    });

    it('note mentions Phase 1 and Phase 2', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'corr-001',
      });

      if (result.status !== 'PROVIDER_PENDING') throw new Error('Expected PROVIDER_PENDING');
      expect(result.note).toContain('Phase 1');
      expect(result.note).toContain('Phase 2');
    });

    it('note mentions operator action required', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'corr-001',
      });

      if (result.status !== 'PROVIDER_PENDING') throw new Error('Expected PROVIDER_PENDING');
      expect(result.note.toLowerCase()).toContain('operator');
    });

    it('returns PROVIDER_PENDING regardless of correlationId', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'any-correlation-id',
      });

      expect(result.status).toBe('PROVIDER_PENDING');
    });

    it('returns PROVIDER_PENDING when walletId and reservationId are supplied (ignored)', async () => {
      const result = await handler.execute({
        payment:       makeExternalPgPayment(),
        correlationId: 'corr-001',
        walletId:      '00000000-0000-4000-a000-000000000001',
        reservationId: '00000000-0000-4000-a000-000000000002',
      });

      expect(result.status).toBe('PROVIDER_PENDING');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Does NOT throw
  // ═══════════════════════════════════════════════════════════════════════════

  describe('never throws', () => {
    it('resolves without throwing for any input', async () => {
      await expect(
        handler.execute({
          payment:       makeExternalPgPayment(),
          correlationId: 'corr-001',
        }),
      ).resolves.toBeDefined();
    });
  });
});
