import { RiskEvaluationOrchestrator }          from './RiskEvaluationOrchestrator';
import { RiskScoringService }                  from '../../domains/risk/application/services/RiskScoringService';
import { GroupedRiskScoringService }           from '../../domains/risk/application/services/GroupedRiskScoringService';
import { RiskRuleGroup }                       from '../../domains/risk/domain/rules/groups/RiskRuleGroup';
import { InMemoryRiskDecisionLogRepository }   from '../../domains/risk/infrastructure/persistence/InMemoryRiskDecisionLogRepository';
import { IRiskRule }                           from '../../domains/risk/domain/rules/IRiskRule';
import { RiskCheckRequest }                    from '../../domains/risk/domain/service/RiskCheckRequest';
import { RiskCheckTrigger }                    from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskDecisionType }                    from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskLevel }                           from '../../domains/risk/domain/enums/RiskLevel.enum';
import { TradeType }                           from '../../domains/trade/domain/enums/TradeType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

function stub(ruleId: string, outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK', reason = 'r'): IRiskRule {
  return {
    ruleId, description: ruleId,
    evaluate: () => {
      switch (outcome) {
        case 'ALLOW': return { type: 'ALLOW' as const };
        case 'SKIP':  return { type: 'SKIP' as const };
        case 'FLAG':  return { type: 'FLAG' as const, reason };
        case 'BLOCK': return { type: 'BLOCK' as const, reason };
      }
    },
  };
}

function makeRequest(overrides: Partial<RiskCheckRequest> = {}): RiskCheckRequest {
  return {
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    tradeType:     TradeType.ITEM_FOR_CASH,
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    correlationId: 'corr-001',
    ...overrides,
  };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('RiskEvaluationOrchestrator', () => {
  let logRepo: InMemoryRiskDecisionLogRepository;

  beforeEach(() => {
    logRepo = new InMemoryRiskDecisionLogRepository();
  });

  // ─── Flat scoring backend ─────────────────────────────────────────────

  describe('flat scoring backend', () => {
    it('evaluates and returns ALLOW when no rules fire', async () => {
      const scoring = new RiskScoringService([stub('a', 'SKIP')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());

      expect(result.isAllowed).toBe(true);
      expect(result.isBlocked).toBe(false);
      expect(result.isFlagged).toBe(false);
      expect(result.score).toBe(0);
      expect(result.level).toBe(RiskLevel.LOW);
    });

    it('evaluates and returns FLAG when rules flag', async () => {
      const scoring = new RiskScoringService([stub('a', 'FLAG', 'suspicious')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());

      expect(result.isFlagged).toBe(true);
      expect(result.decision).toBe(RiskDecisionType.FLAG);
      expect(result.score).toBe(20);
    });

    it('evaluates and returns BLOCK when rules block', async () => {
      const scoring = new RiskScoringService([stub('a', 'BLOCK', 'blocked!')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());

      expect(result.isBlocked).toBe(true);
      expect(result.decision).toBe(RiskDecisionType.BLOCK);
      expect(result.reason).toBe('blocked!');
    });

    it('persists the decision log', async () => {
      const scoring = new RiskScoringService([stub('a', 'FLAG', 'test')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());

      expect(logRepo.size).toBe(1);
      const log = await logRepo.findById(result.riskLogId);
      expect(log).toBeDefined();
      expect(log!.decision).toBe(RiskDecisionType.FLAG);
      expect(log!.score).toBe(20);
    });

    it('log contains rule contributions', async () => {
      const scoring = new RiskScoringService([
        stub('rule-a', 'FLAG', 'reason A'),
        stub('rule-b', 'BLOCK', 'reason B'),
      ]);
      const orch = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());
      const log    = await logRepo.findById(result.riskLogId);

      expect(log!.rulesFired).toHaveLength(2);
      expect(log!.rulesFired[0].ruleId).toBe('rule-a');
      expect(log!.rulesFired[1].ruleId).toBe('rule-b');
    });

    it('includes request context in the log', async () => {
      const scoring = new RiskScoringService([]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest({
        tradeId: 'trade-xyz',
        trigger: RiskCheckTrigger.PAYMENT_PROCESSING,
      }));

      const log = await logRepo.findById(result.riskLogId);
      expect(log!.tradeId).toBe('trade-xyz');
      expect(log!.trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
      expect(log!.buyerId).toBe('buyer-001');
    });
  });

  // ─── Grouped scoring backend ──────────────────────────────────────────

  describe('grouped scoring backend', () => {
    it('evaluates groups and produces weighted score', async () => {
      const grouped = new GroupedRiskScoringService([
        new RiskRuleGroup({
          groupId: 'account-risk', displayName: 'Account Risk',
          description: 'd', rules: [stub('val', 'FLAG', 'high value')], weight: 1.5,
        }),
        new RiskRuleGroup({
          groupId: 'velocity', displayName: 'Velocity',
          description: 'd', rules: [stub('rapid', 'FLAG', 'fast')],
        }),
      ]);
      const orch = RiskEvaluationOrchestrator.withGroupedScoring(grouped, logRepo);

      const result = await orch.evaluate(makeRequest());

      // account-risk: 20 × 1.5 = 30, velocity: 20 × 1.0 = 20, total = 50
      expect(result.score).toBe(50);
      expect(result.isFlagged).toBe(true);
    });

    it('persists group summaries in the log', async () => {
      const grouped = new GroupedRiskScoringService([
        new RiskRuleGroup({
          groupId: 'g1', displayName: 'Group 1',
          description: 'd', rules: [stub('a', 'FLAG')], weight: 2.0,
        }),
      ]);
      const orch = RiskEvaluationOrchestrator.withGroupedScoring(grouped, logRepo);

      const result = await orch.evaluate(makeRequest());
      const log    = await logRepo.findById(result.riskLogId);

      expect(log!.groups).toBeDefined();
      expect(log!.groups).toHaveLength(1);
      expect(log!.groups![0].groupId).toBe('g1');
      expect(log!.groups![0].weight).toBe(2.0);
      expect(log!.groups![0].flags).toBe(1);
    });
  });

  // ─── Different triggers ───────────────────────────────────────────────

  describe('different triggers (no duplication)', () => {
    it('works with TRADE_INITIATION trigger', async () => {
      const scoring = new RiskScoringService([stub('a', 'SKIP')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest({
        trigger: RiskCheckTrigger.TRADE_INITIATION,
      }));
      expect(result.isAllowed).toBe(true);
    });

    it('works with PAYMENT_PROCESSING trigger', async () => {
      const scoring = new RiskScoringService([stub('a', 'FLAG', 'payment risk')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest({
        trigger: RiskCheckTrigger.PAYMENT_PROCESSING,
        tradeId: 'trade-001',
      }));
      expect(result.isFlagged).toBe(true);
    });

    it('works with ACCOUNT_LISTING_CREATION trigger', async () => {
      const scoring = new RiskScoringService([stub('a', 'BLOCK', 'suspicious account')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest({
        trigger: RiskCheckTrigger.ACCOUNT_LISTING_CREATION,
      }));
      expect(result.isBlocked).toBe(true);
    });

    it('all triggers use the same orchestrator (no duplicated logic)', async () => {
      const scoring = new RiskScoringService([stub('a', 'FLAG', 'flagged')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      await orch.evaluate(makeRequest({ trigger: RiskCheckTrigger.TRADE_INITIATION }));
      await orch.evaluate(makeRequest({ trigger: RiskCheckTrigger.PAYMENT_PROCESSING, tradeId: 't1' }));
      await orch.evaluate(makeRequest({ trigger: RiskCheckTrigger.ACCOUNT_LISTING_CREATION }));

      expect(logRepo.size).toBe(3);
    });
  });

  // ─── Log persistence failure is non-blocking ──────────────────────────

  describe('log persistence failure', () => {
    it('still returns the risk result even if logging fails', async () => {
      const scoring = new RiskScoringService([stub('a', 'FLAG', 'test')]);

      // Create a repo that throws on save.
      const failingRepo = {
        save: async () => { throw new Error('DB down'); },
        findById: async () => undefined,
        findByTradeId: async () => [],
        findByBuyerId: async () => [],
        findBySellerId: async () => [],
        findByDecision: async () => [],
        count: async () => 0,
      };

      const orch = RiskEvaluationOrchestrator.withFlatScoring(scoring, failingRepo);
      const result = await orch.evaluate(makeRequest());

      // Result is still computed and returned.
      expect(result.isFlagged).toBe(true);
      expect(result.score).toBe(20);
    });
  });

  // ─── RiskEvaluationResult accessors ───────────────────────────────────

  describe('RiskEvaluationResult', () => {
    it('exposes riskLogId for linking', async () => {
      const scoring = new RiskScoringService([]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());
      expect(result.riskLogId).toBeTruthy();
      expect(result.riskLogId).toBe(result.log.logId);
    });

    it('exposes primaryRuleId', async () => {
      const scoring = new RiskScoringService([stub('my-rule', 'BLOCK', 'bad')]);
      const orch    = RiskEvaluationOrchestrator.withFlatScoring(scoring, logRepo);

      const result = await orch.evaluate(makeRequest());
      expect(result.primaryRuleId).toBe('my-rule');
    });
  });
});
