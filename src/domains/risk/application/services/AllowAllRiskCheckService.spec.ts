import { jest } from '@jest/globals';
import { AllowAllRiskCheckService } from './AllowAllRiskCheckService';
import { InMemoryRiskLogRepository } from '../../infrastructure/persistence/InMemoryRiskLogRepository';
import { RiskDecisionType } from '../../domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domain/enums/RiskCheckTrigger.enum';
import { RiskCheckRequest } from '../../domain/service/RiskCheckRequest';
import { TradeType } from '../../../trade/domain/enums/TradeType.enum';
import { PaymentMethod } from '../../../payment/domain/enums/PaymentMethod.enum';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeRequest(overrides: Partial<RiskCheckRequest> = {}): RiskCheckRequest {
  return {
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    tradeType:     TradeType.ITEM_FOR_CASH,
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    correlationId: 'corr-001',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.MILEAGE,
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('AllowAllRiskCheckService', () => {
  let logRepo: InMemoryRiskLogRepository;
  let service: AllowAllRiskCheckService;

  beforeEach(() => {
    logRepo = new InMemoryRiskLogRepository();
    service = new AllowAllRiskCheckService(logRepo);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Decision type
  // ═══════════════════════════════════════════════════════════════════════════

  describe('always returns ALLOW', () => {
    it('returns type ALLOW for a standard TRADE_INITIATION request', async () => {
      const decision = await service.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('returns type ALLOW for PAYMENT_PROCESSING trigger', async () => {
      const decision = await service.check(
        makeRequest({ trigger: RiskCheckTrigger.PAYMENT_PROCESSING }),
      );
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('returns type ALLOW regardless of amount', async () => {
      const low  = await service.check(makeRequest({ amount: 1 }));
      const high = await service.check(makeRequest({ amount: 999_999_999, correlationId: 'c2' }));

      expect(low.type).toBe(RiskDecisionType.ALLOW);
      expect(high.type).toBe(RiskDecisionType.ALLOW);
    });

    it('returns type ALLOW for EXTERNAL_PG payment method', async () => {
      const decision = await service.check(
        makeRequest({ paymentMethod: PaymentMethod.EXTERNAL_PG }),
      );
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Decision shape
  // ═══════════════════════════════════════════════════════════════════════════

  describe('decision shape', () => {
    it('decision has a non-empty decisionId (UUID)', async () => {
      const decision = await service.check(makeRequest());
      expect(typeof decision.decisionId).toBe('string');
      expect(decision.decisionId.length).toBeGreaterThan(0);
    });

    it('decision carries the correct buyerId', async () => {
      const decision = await service.check(makeRequest({ buyerId: 'buyer-xyz' }));
      expect(decision.buyerId).toBe('buyer-xyz');
    });

    it('decision carries the correct sellerId', async () => {
      const decision = await service.check(makeRequest({ sellerId: 'seller-xyz' }));
      expect(decision.sellerId).toBe('seller-xyz');
    });

    it('decision carries the correct trigger', async () => {
      const decision = await service.check(
        makeRequest({ trigger: RiskCheckTrigger.PAYMENT_PROCESSING }),
      );
      expect(decision.trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
    });

    it('decision carries the correlationId from the request', async () => {
      const decision = await service.check(makeRequest({ correlationId: 'my-corr-id' }));
      expect(decision.correlationId).toBe('my-corr-id');
    });

    it('decision.decidedAt is a recent Date', async () => {
      const before   = new Date();
      const decision = await service.check(makeRequest());
      const after    = new Date();

      expect(decision.decidedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(decision.decidedAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });

    it('ALLOW decision has no reason', async () => {
      const decision = await service.check(makeRequest());
      expect(decision.reason).toBeUndefined();
    });

    it('ALLOW decision has no ruleId', async () => {
      const decision = await service.check(makeRequest());
      expect(decision.ruleId).toBeUndefined();
    });

    it('decision.tradeId is absent for TRADE_INITIATION (trade not created yet)', async () => {
      const decision = await service.check(makeRequest({ tradeId: undefined }));
      expect(decision.tradeId).toBeUndefined();
    });

    it('decision.tradeId is present when supplied (PAYMENT_PROCESSING)', async () => {
      const decision = await service.check(
        makeRequest({
          trigger:  RiskCheckTrigger.PAYMENT_PROCESSING,
          tradeId:  'trade-abc',
        }),
      );
      expect(decision.tradeId).toBe('trade-abc');
    });

    it('each call returns a distinct decisionId', async () => {
      const d1 = await service.check(makeRequest());
      const d2 = await service.check(makeRequest());

      expect(d1.decisionId).not.toBe(d2.decisionId);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Logging
  // ═══════════════════════════════════════════════════════════════════════════

  describe('logging', () => {
    it('persists the decision to the log repository', async () => {
      await service.check(makeRequest());
      expect(logRepo.size).toBe(1);
    });

    it('persists a second decision independently', async () => {
      await service.check(makeRequest({ correlationId: 'c1' }));
      await service.check(makeRequest({ correlationId: 'c2' }));
      expect(logRepo.size).toBe(2);
    });

    it('the persisted decision matches the returned decision', async () => {
      const returned  = await service.check(makeRequest());
      const persisted = await logRepo.findById(returned.decisionId);

      expect(persisted).toBeDefined();
      expect(persisted!.decisionId).toBe(returned.decisionId);
      expect(persisted!.type).toBe(RiskDecisionType.ALLOW);
    });

    it('decision is persisted before being returned', async () => {
      // Arrange: spy on save to confirm it was called before check() resolves
      const saveSpy = jest.spyOn(logRepo, 'save');
      const decision = await service.check(makeRequest());

      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({
        decisionId: decision.decisionId,
      }));

      saveSpy.mockRestore();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Does NOT throw
  // ═══════════════════════════════════════════════════════════════════════════

  describe('never throws for any valid request', () => {
    it('resolves without throwing for a minimal request', async () => {
      await expect(
        service.check({
          buyerId:       'b',
          sellerId:      's',
          tradeType:     TradeType.ITEM_FOR_ITEM,
          trigger:       RiskCheckTrigger.TRADE_INITIATION,
          correlationId: 'c',
        }),
      ).resolves.toBeDefined();
    });
  });
});
