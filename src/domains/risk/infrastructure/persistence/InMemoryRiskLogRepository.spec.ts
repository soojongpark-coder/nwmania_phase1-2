import { InMemoryRiskLogRepository } from './InMemoryRiskLogRepository';
import { RiskDecision } from '../../domain/model/RiskDecision';
import { RiskDecisionType } from '../../domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domain/enums/RiskCheckTrigger.enum';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeDecision(overrides: Partial<RiskDecision> = {}): RiskDecision {
  return {
    decisionId:    `decision-${Math.random().toString(36).slice(2)}`,
    tradeId:       'trade-001',
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    type:          RiskDecisionType.ALLOW,
    decidedAt:     new Date(),
    correlationId: 'corr-001',
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('InMemoryRiskLogRepository', () => {
  let repo: InMemoryRiskLogRepository;

  beforeEach(() => {
    repo = new InMemoryRiskLogRepository();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Initial state
  // ═══════════════════════════════════════════════════════════════════════════

  describe('initial state', () => {
    it('starts empty', () => {
      expect(repo.size).toBe(0);
    });

    it('findByTradeId returns empty array when no entries', async () => {
      const result = await repo.findByTradeId('trade-001');
      expect(result).toEqual([]);
    });

    it('findById returns undefined when not found', async () => {
      const result = await repo.findById('no-such-id');
      expect(result).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // save
  // ═══════════════════════════════════════════════════════════════════════════

  describe('save', () => {
    it('increments size after each save', async () => {
      await repo.save(makeDecision({ decisionId: 'd-1' }));
      expect(repo.size).toBe(1);

      await repo.save(makeDecision({ decisionId: 'd-2' }));
      expect(repo.size).toBe(2);
    });

    it('persists the decision so findById can retrieve it', async () => {
      const decision = makeDecision({ decisionId: 'abc-123' });
      await repo.save(decision);

      const found = await repo.findById('abc-123');
      expect(found).toBeDefined();
      expect(found!.decisionId).toBe('abc-123');
    });

    it('saves all fields faithfully', async () => {
      const decision = makeDecision({
        decisionId:    'full-decision',
        tradeId:       'trade-xyz',
        buyerId:       'buyer-abc',
        sellerId:      'seller-def',
        trigger:       RiskCheckTrigger.PAYMENT_PROCESSING,
        type:          RiskDecisionType.FLAG,
        reason:        'velocity anomaly',
        ruleId:        'rule-v001',
        correlationId: 'corr-xyz',
      });

      await repo.save(decision);

      const found = await repo.findById('full-decision');
      expect(found).toEqual(decision);
    });

    it('allows saving a decision without tradeId (TRADE_INITIATION before trade exists)', async () => {
      const decision = makeDecision({ decisionId: 'no-trade', tradeId: undefined });
      await expect(repo.save(decision)).resolves.not.toThrow();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // findById
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findById', () => {
    it('returns the correct decision by decisionId', async () => {
      await repo.save(makeDecision({ decisionId: 'find-me', tradeId: 'trade-A' }));
      await repo.save(makeDecision({ decisionId: 'not-me',  tradeId: 'trade-B' }));

      const found = await repo.findById('find-me');
      expect(found!.tradeId).toBe('trade-A');
    });

    it('returns undefined for an unknown decisionId', async () => {
      await repo.save(makeDecision());
      expect(await repo.findById('unknown')).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // findByTradeId
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findByTradeId', () => {
    it('returns all decisions for a given tradeId', async () => {
      await repo.save(makeDecision({ decisionId: 'd1', tradeId: 'trade-A' }));
      await repo.save(makeDecision({ decisionId: 'd2', tradeId: 'trade-A' }));
      await repo.save(makeDecision({ decisionId: 'd3', tradeId: 'trade-B' }));

      const results = await repo.findByTradeId('trade-A');
      expect(results).toHaveLength(2);
      expect(results.map((r) => r.decisionId)).toEqual(['d1', 'd2']);
    });

    it('returns empty array when tradeId has no decisions', async () => {
      await repo.save(makeDecision({ tradeId: 'trade-A' }));
      const results = await repo.findByTradeId('trade-B');
      expect(results).toEqual([]);
    });

    it('preserves insertion order', async () => {
      for (let i = 1; i <= 5; i++) {
        await repo.save(makeDecision({ decisionId: `d${i}`, tradeId: 'trade-order' }));
      }

      const results = await repo.findByTradeId('trade-order');
      expect(results.map((r) => r.decisionId)).toEqual(['d1', 'd2', 'd3', 'd4', 'd5']);
    });

    it('does NOT include decisions where tradeId is absent', async () => {
      // TRADE_INITIATION decision — no tradeId yet
      await repo.save(makeDecision({ decisionId: 'pre-trade', tradeId: undefined }));
      await repo.save(makeDecision({ decisionId: 'with-trade', tradeId: 'trade-A' }));

      const results = await repo.findByTradeId('trade-A');
      expect(results).toHaveLength(1);
      expect(results[0].decisionId).toBe('with-trade');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // all (test helper)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('all (test helper)', () => {
    it('returns all decisions in insertion order', async () => {
      await repo.save(makeDecision({ decisionId: 'a' }));
      await repo.save(makeDecision({ decisionId: 'b' }));
      await repo.save(makeDecision({ decisionId: 'c' }));

      const all = repo.all;
      expect(all.map((d) => d.decisionId)).toEqual(['a', 'b', 'c']);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Isolation between instances
  // ═══════════════════════════════════════════════════════════════════════════

  describe('instance isolation', () => {
    it('two instances do not share state', async () => {
      const repo2 = new InMemoryRiskLogRepository();
      await repo.save(makeDecision({ decisionId: 'only-in-repo1' }));

      expect(repo.size).toBe(1);
      expect(repo2.size).toBe(0);
    });
  });
});
