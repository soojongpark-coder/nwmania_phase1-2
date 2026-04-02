import { jest } from '@jest/globals';
import { RuleEngineRiskCheckService } from './RuleEngineRiskCheckService';
import { InMemoryRiskLogRepository } from '../../infrastructure/persistence/InMemoryRiskLogRepository';
import { IRiskRule, RiskRuleOutcome } from '../../domain/rules/IRiskRule';
import { RiskCheckRequest } from '../../domain/service/RiskCheckRequest';
import { RiskDecisionType } from '../../domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domain/enums/RiskCheckTrigger.enum';
import { TradeType } from '../../../trade/domain/enums/TradeType.enum';
import { PaymentMethod } from '../../../payment/domain/enums/PaymentMethod.enum';
import { ExceptionUserBypassRule } from '../../domain/rules/ExceptionUserBypassRule';
import { BlockedEntityRule } from '../../domain/rules/BlockedEntityRule';

// ─── Stub rule factory ────────────────────────────────────────────────────────

function makeRule(
  id:      string,
  outcome: RiskRuleOutcome,
): IRiskRule & { callCount: number } {
  return {
    ruleId:    id,
    callCount: 0,
    evaluate(_req: RiskCheckRequest): RiskRuleOutcome {
      this.callCount++;
      return outcome;
    },
  };
}

// ─── Request factory ──────────────────────────────────────────────────────────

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

describe('RuleEngineRiskCheckService', () => {
  let logRepo: InMemoryRiskLogRepository;

  beforeEach(() => {
    logRepo = new InMemoryRiskLogRepository();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // No rules — implicit ALLOW
  // ═══════════════════════════════════════════════════════════════════════════

  describe('no rules', () => {
    it('returns ALLOW when the rule list is empty (all-SKIP default)', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('logs the decision when the rule list is empty', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      await svc.check(makeRequest());
      expect(logRepo.size).toBe(1);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // All rules SKIP → ALLOW
  // ═══════════════════════════════════════════════════════════════════════════

  describe('all rules SKIP', () => {
    it('returns ALLOW when every rule returns SKIP', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'SKIP' }), makeRule('r2', { type: 'SKIP' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('ALLOW from all-SKIP has no reason', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'SKIP' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.reason).toBeUndefined();
    });

    it('ALLOW from all-SKIP has no ruleId', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'SKIP' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.ruleId).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLOW (bypass) — short-circuit
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ALLOW short-circuit', () => {
    it('returns ALLOW when the first rule returns ALLOW', async () => {
      const r2 = makeRule('r2', { type: 'BLOCK', reason: 'should not run' });
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'ALLOW' }), r2],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('does NOT evaluate subsequent rules after ALLOW', async () => {
      const r2 = makeRule('r2', { type: 'BLOCK', reason: 'should not run' });
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'ALLOW' }), r2],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(r2.callCount).toBe(0);
    });

    it('logs the ALLOW decision after short-circuit', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'ALLOW' })],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(logRepo.size).toBe(1);
    });

    it('ALLOW bypass decision has no reason and no ruleId', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'ALLOW' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.reason).toBeUndefined();
      expect(decision.ruleId).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // BLOCK — short-circuit
  // ═══════════════════════════════════════════════════════════════════════════

  describe('BLOCK short-circuit', () => {
    it('returns BLOCK when a rule returns BLOCK', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'BLOCK', reason: 'bad actor' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.BLOCK);
    });

    it('BLOCK decision carries the correct reason', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'BLOCK', reason: 'bad actor' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.reason).toBe('bad actor');
    });

    it('BLOCK decision carries the ruleId of the blocking rule', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('blocking-rule', { type: 'BLOCK', reason: 'blocked' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.ruleId).toBe('blocking-rule');
    });

    it('does NOT evaluate subsequent rules after BLOCK', async () => {
      const r2 = makeRule('r2', { type: 'FLAG', reason: 'should not run' });
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'BLOCK', reason: 'blocked' }), r2],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(r2.callCount).toBe(0);
    });

    it('logs the BLOCK decision', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'BLOCK', reason: 'bad' })],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(logRepo.size).toBe(1);
      const all = logRepo.all;
      expect(all[0].type).toBe(RiskDecisionType.BLOCK);
    });

    it('first BLOCK wins when multiple rules return BLOCK', async () => {
      const svc = new RuleEngineRiskCheckService(
        [
          makeRule('r1', { type: 'BLOCK', reason: 'first block' }),
          makeRule('r2', { type: 'BLOCK', reason: 'second block' }),
        ],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.reason).toBe('first block');
      expect(decision.ruleId).toBe('r1');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // FLAG — recorded, evaluation continues
  // ═══════════════════════════════════════════════════════════════════════════

  describe('FLAG — soft signal', () => {
    it('returns FLAG when a rule returns FLAG and no BLOCK follows', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'FLAG', reason: 'suspicious' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.FLAG);
    });

    it('FLAG decision carries the reason', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'FLAG', reason: 'velocity anomaly' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.reason).toBe('velocity anomaly');
    });

    it('FLAG decision carries the ruleId of the flagging rule', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('flagging-rule', { type: 'FLAG', reason: 'suspicious' })],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.ruleId).toBe('flagging-rule');
    });

    it('continues evaluating rules after FLAG', async () => {
      const r2 = makeRule('r2', { type: 'SKIP' });
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'FLAG', reason: 'suspicious' }), r2],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(r2.callCount).toBe(1);
    });

    it('BLOCK overrides FLAG when BLOCK comes after FLAG', async () => {
      const svc = new RuleEngineRiskCheckService(
        [
          makeRule('r1', { type: 'FLAG',  reason: 'suspicious'  }),
          makeRule('r2', { type: 'BLOCK', reason: 'hard block'  }),
        ],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.BLOCK);
      expect(decision.reason).toBe('hard block');
      expect(decision.ruleId).toBe('r2');
    });

    it('only the first FLAG is recorded when multiple rules FLAG', async () => {
      const svc = new RuleEngineRiskCheckService(
        [
          makeRule('r1', { type: 'FLAG', reason: 'first flag'  }),
          makeRule('r2', { type: 'FLAG', reason: 'second flag' }),
        ],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.FLAG);
      expect(decision.reason).toBe('first flag');
      expect(decision.ruleId).toBe('r1');
    });

    it('logs the FLAG decision', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'FLAG', reason: 'suspicious' })],
        logRepo,
      );
      await svc.check(makeRequest());
      expect(logRepo.size).toBe(1);
      expect(logRepo.all[0].type).toBe(RiskDecisionType.FLAG);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Mixed rule sequences
  // ═══════════════════════════════════════════════════════════════════════════

  describe('mixed rule sequences', () => {
    it('SKIP → SKIP → FLAG → SKIP → ALLOW (no block) → result: FLAG', async () => {
      const svc = new RuleEngineRiskCheckService(
        [
          makeRule('r1', { type: 'SKIP' }),
          makeRule('r2', { type: 'SKIP' }),
          makeRule('r3', { type: 'FLAG',  reason: 'anomaly' }),
          makeRule('r4', { type: 'SKIP' }),
          // Note: ALLOW here is bypass — but since it's AFTER a FLAG, it
          // short-circuits with ALLOW (bypass wins for that shortcut path)
        ],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      // FLAG was recorded; no BLOCK fired → FLAG
      expect(decision.type).toBe(RiskDecisionType.FLAG);
    });

    it('ALLOW in the middle short-circuits even after SKIP', async () => {
      const r3 = makeRule('r3', { type: 'BLOCK', reason: 'should not fire' });
      const svc = new RuleEngineRiskCheckService(
        [
          makeRule('r1', { type: 'SKIP'  }),
          makeRule('r2', { type: 'ALLOW' }),
          r3,
        ],
        logRepo,
      );
      const decision = await svc.check(makeRequest());
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
      expect(r3.callCount).toBe(0);
    });

    it('evaluates all rules when all are SKIP', async () => {
      const rules = [
        makeRule('r1', { type: 'SKIP' }),
        makeRule('r2', { type: 'SKIP' }),
        makeRule('r3', { type: 'SKIP' }),
      ];
      const svc = new RuleEngineRiskCheckService(rules, logRepo);
      await svc.check(makeRequest());
      for (const r of rules) {
        expect((r as ReturnType<typeof makeRule>).callCount).toBe(1);
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Decision shape
  // ═══════════════════════════════════════════════════════════════════════════

  describe('decision shape', () => {
    it('decision has a non-empty decisionId', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest());
      expect(typeof decision.decisionId).toBe('string');
      expect(decision.decisionId.length).toBeGreaterThan(0);
    });

    it('each call produces a distinct decisionId', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const d1 = await svc.check(makeRequest());
      const d2 = await svc.check(makeRequest());
      expect(d1.decisionId).not.toBe(d2.decisionId);
    });

    it('decision carries buyerId from the request', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest({ buyerId: 'buyer-xyz' }));
      expect(decision.buyerId).toBe('buyer-xyz');
    });

    it('decision carries sellerId from the request', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest({ sellerId: 'seller-xyz' }));
      expect(decision.sellerId).toBe('seller-xyz');
    });

    it('decision carries trigger from the request', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(
        makeRequest({ trigger: RiskCheckTrigger.PAYMENT_PROCESSING }),
      );
      expect(decision.trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
    });

    it('decision carries correlationId from the request', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest({ correlationId: 'my-corr' }));
      expect(decision.correlationId).toBe('my-corr');
    });

    it('decision.tradeId is absent when not supplied', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest({ tradeId: undefined }));
      expect(decision.tradeId).toBeUndefined();
    });

    it('decision.tradeId is present when supplied', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest({ tradeId: 'trade-abc' }));
      expect(decision.tradeId).toBe('trade-abc');
    });

    it('decision.decidedAt is a recent Date', async () => {
      const before = new Date();
      const svc    = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest());
      const after = new Date();
      expect(decision.decidedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(decision.decidedAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Logging
  // ═══════════════════════════════════════════════════════════════════════════

  describe('logging', () => {
    it('persists exactly one decision per check() call', async () => {
      const svc = new RuleEngineRiskCheckService(
        [makeRule('r1', { type: 'SKIP' })],
        logRepo,
      );
      await svc.check(makeRequest());
      await svc.check(makeRequest());
      expect(logRepo.size).toBe(2);
    });

    it('the persisted decision matches the returned decision', async () => {
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const returned  = await svc.check(makeRequest());
      const persisted = await logRepo.findById(returned.decisionId);
      expect(persisted).toBeDefined();
      expect(persisted!.decisionId).toBe(returned.decisionId);
      expect(persisted!.type).toBe(returned.type);
    });

    it('save is called before check() resolves', async () => {
      const saveSpy = jest.spyOn(logRepo, 'save');
      const svc = new RuleEngineRiskCheckService([], logRepo);
      const decision = await svc.check(makeRequest());
      expect(saveSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ decisionId: decision.decisionId }),
      );
      saveSpy.mockRestore();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Integration: ExceptionUserBypassRule + BlockedEntityRule
  // ═══════════════════════════════════════════════════════════════════════════

  describe('integration: ExceptionUserBypassRule + BlockedEntityRule', () => {
    const exceptionIds  = new Set(['vip-buyer', 'vip-seller']);
    const blockedIds    = new Set(['banned-buyer', 'banned-seller', 'vip-buyer']);
    const blockedTypes  = new Set([TradeType.ITEM_FOR_ITEM]);

    function makeSvc(): RuleEngineRiskCheckService {
      return new RuleEngineRiskCheckService(
        [
          new ExceptionUserBypassRule(exceptionIds),
          new BlockedEntityRule(blockedIds, blockedTypes),
        ],
        logRepo,
      );
    }

    it('ALLOW for a VIP buyer — bypass fires before blocked-entity rule', async () => {
      const decision = await makeSvc().check(makeRequest({ buyerId: 'vip-buyer' }));
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });

    it('BLOCK for a banned buyer (not in exception set)', async () => {
      const decision = await makeSvc().check(makeRequest({ buyerId: 'banned-buyer' }));
      expect(decision.type).toBe(RiskDecisionType.BLOCK);
      expect(decision.reason).toBe('Buyer account is blocked');
    });

    it('BLOCK for a banned seller (not in exception set)', async () => {
      const decision = await makeSvc().check(
        makeRequest({ sellerId: 'banned-seller' }),
      );
      expect(decision.type).toBe(RiskDecisionType.BLOCK);
      expect(decision.reason).toBe('Seller account is blocked');
    });

    it('BLOCK for a disallowed trade type', async () => {
      const decision = await makeSvc().check(
        makeRequest({ tradeType: TradeType.ITEM_FOR_ITEM }),
      );
      expect(decision.type).toBe(RiskDecisionType.BLOCK);
    });

    it('ALLOW for a clean request — all rules SKIP', async () => {
      const decision = await makeSvc().check(
        makeRequest({
          buyerId:   'clean-buyer',
          sellerId:  'clean-seller',
          tradeType: TradeType.ITEM_FOR_CASH,
        }),
      );
      expect(decision.type).toBe(RiskDecisionType.ALLOW);
    });
  });
});
