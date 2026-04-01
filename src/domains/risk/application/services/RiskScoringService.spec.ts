import { RiskScoringService, RuleWeightOverride } from './RiskScoringService';
import { IRiskRule }          from '../../domain/rules/IRiskRule';
import { RiskCheckRequest }   from '../../domain/service/RiskCheckRequest';
import { RiskLevel }          from '../../domain/enums/RiskLevel.enum';
import { RiskCheckTrigger }   from '../../domain/enums/RiskCheckTrigger.enum';
import { TradeType }          from '../../../trade/domain/enums/TradeType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const BASE_REQUEST: RiskCheckRequest = {
  buyerId:       'buyer-001',
  sellerId:      'seller-001',
  tradeType:     TradeType.ITEM_FOR_CASH,
  trigger:       RiskCheckTrigger.TRADE_INITIATION,
  correlationId: 'test-corr',
};

/** Create a stub rule that always returns a fixed result. */
function stubRule(
  ruleId: string,
  outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK',
  reason = 'test reason',
): IRiskRule {
  return {
    ruleId,
    description: `Stub: ${ruleId}`,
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

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('RiskScoringService', () => {
  // ─── Basic evaluation ─────────────────────────────────────────────────

  describe('basic evaluation', () => {
    it('returns zero score when all rules SKIP', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'SKIP'),
        stubRule('rule-b', 'SKIP'),
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(0);
      expect(score.level).toBe(RiskLevel.LOW);
    });

    it('returns zero score when all rules ALLOW', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'ALLOW'),
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(0);
    });

    it('scores FLAG at default 20 points', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'FLAG'),
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(20);
      expect(score.level).toBe(RiskLevel.LOW);
    });

    it('scores BLOCK at default 50 points', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'BLOCK'),
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(50);
      expect(score.level).toBe(RiskLevel.MEDIUM);
    });
  });

  // ─── Aggregation ──────────────────────────────────────────────────────

  describe('aggregation', () => {
    it('sums multiple FLAG contributions', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'FLAG'),
        stubRule('rule-b', 'FLAG'),
        stubRule('rule-c', 'FLAG'),
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(60); // 3 × 20
      expect(score.level).toBe(RiskLevel.HIGH);
    });

    it('sums FLAG and BLOCK together', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'FLAG'),   // 20
        stubRule('rule-b', 'BLOCK'),  // 50
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(70);
      expect(score.level).toBe(RiskLevel.HIGH);
    });

    it('evaluates ALL rules (no short-circuit)', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'BLOCK'),  // 50
        stubRule('rule-b', 'FLAG'),   // 20
        stubRule('rule-c', 'FLAG'),   // 20
      ]);
      const score = service.evaluate(BASE_REQUEST);
      // Unlike RiskRuleEngine, all 3 rules contribute.
      expect(score.score).toBe(90);
      expect(score.contributions).toHaveLength(3);
    });

    it('clamps total to 100', () => {
      const service = new RiskScoringService([
        stubRule('a', 'BLOCK'),  // 50
        stubRule('b', 'BLOCK'),  // 50
        stubRule('c', 'FLAG'),   // 20
      ]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(100);
      expect(score.level).toBe(RiskLevel.CRITICAL);
    });
  });

  // ─── Custom weights ───────────────────────────────────────────────────

  describe('custom weights', () => {
    it('uses custom flag points', () => {
      const service = new RiskScoringService(
        [stubRule('rule-a', 'FLAG')],
        { flagPoints: 35 },
      );
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(35);
    });

    it('uses custom block points', () => {
      const service = new RiskScoringService(
        [stubRule('rule-a', 'BLOCK')],
        { blockPoints: 75 },
      );
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(75);
    });
  });

  // ─── Per-rule overrides ───────────────────────────────────────────────

  describe('per-rule overrides', () => {
    it('overrides points for a specific rule', () => {
      const overrides: RuleWeightOverride[] = [
        { ruleId: 'high-amount', points: 40 },
      ];
      const service = new RiskScoringService(
        [
          stubRule('high-amount', 'FLAG'),  // override: 40 instead of 20
          stubRule('velocity',    'FLAG'),  // default: 20
        ],
        {},
        overrides,
      );
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(60);

      const highAmount = score.contributions.find((c) => c.ruleId === 'high-amount');
      expect(highAmount!.points).toBe(40);

      const velocity = score.contributions.find((c) => c.ruleId === 'velocity');
      expect(velocity!.points).toBe(20);
    });

    it('override applies only to FLAG/BLOCK, not SKIP/ALLOW', () => {
      const service = new RiskScoringService(
        [stubRule('bypassed', 'ALLOW')],
        {},
        [{ ruleId: 'bypassed', points: 99 }],
      );
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(0); // ALLOW uses default 0, not override
    });
  });

  // ─── Explainability ───────────────────────────────────────────────────

  describe('explainability', () => {
    it('preserves all contributions in order', () => {
      const service = new RiskScoringService([
        stubRule('rule-a', 'FLAG', 'reason A'),
        stubRule('rule-b', 'SKIP'),
        stubRule('rule-c', 'BLOCK', 'reason C'),
      ]);
      const score = service.evaluate(BASE_REQUEST);

      expect(score.contributions).toHaveLength(3);
      expect(score.contributions[0].ruleId).toBe('rule-a');
      expect(score.contributions[0].reason).toBe('reason A');
      expect(score.contributions[1].ruleId).toBe('rule-b');
      expect(score.contributions[1].reason).toBeUndefined();
      expect(score.contributions[2].ruleId).toBe('rule-c');
      expect(score.contributions[2].reason).toBe('reason C');
    });

    it('includes rule description', () => {
      const service = new RiskScoringService([stubRule('my-rule', 'FLAG')]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.contributions[0].description).toBe('Stub: my-rule');
    });

    it('explain() includes all active rules', () => {
      const service = new RiskScoringService([
        stubRule('a', 'FLAG', 'first flag'),
        stubRule('b', 'BLOCK', 'hard block'),
      ]);
      const explanation = service.evaluate(BASE_REQUEST).explain();
      expect(explanation).toContain('first flag');
      expect(explanation).toContain('hard block');
    });
  });

  // ─── No Trade mutation ────────────────────────────────────────────────

  describe('no side effects', () => {
    it('does not modify the request object', () => {
      const request = { ...BASE_REQUEST };
      const frozen  = Object.freeze(request);
      const service = new RiskScoringService([stubRule('a', 'FLAG')]);

      // Should not throw (no mutation of request).
      expect(() => service.evaluate(frozen)).not.toThrow();
    });
  });

  // ─── Empty rules ──────────────────────────────────────────────────────

  describe('empty rules', () => {
    it('returns zero score with no rules', () => {
      const service = new RiskScoringService([]);
      const score = service.evaluate(BASE_REQUEST);
      expect(score.score).toBe(0);
      expect(score.contributions).toHaveLength(0);
    });
  });

  // ─── weights accessor ─────────────────────────────────────────────────

  describe('weights accessor', () => {
    it('returns configured weights', () => {
      const service = new RiskScoringService([], { flagPoints: 15, blockPoints: 80 });
      expect(service.weights.flagPoints).toBe(15);
      expect(service.weights.blockPoints).toBe(80);
      expect(service.weights.allowPoints).toBe(0);
      expect(service.weights.skipPoints).toBe(0);
    });
  });
});
