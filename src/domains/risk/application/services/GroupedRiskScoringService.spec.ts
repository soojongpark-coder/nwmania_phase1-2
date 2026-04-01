import { GroupedRiskScoringService } from './GroupedRiskScoringService';
import { RiskRuleGroup }            from '../../domain/rules/groups/RiskRuleGroup';
import { IRiskRule }                from '../../domain/rules/IRiskRule';
import { RiskCheckRequest }         from '../../domain/service/RiskCheckRequest';
import { RiskLevel }                from '../../domain/enums/RiskLevel.enum';
import { RiskCheckTrigger }         from '../../domain/enums/RiskCheckTrigger.enum';
import { TradeType }                from '../../../trade/domain/enums/TradeType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const REQ: RiskCheckRequest = {
  buyerId: 'buyer', sellerId: 'seller',
  tradeType: TradeType.ITEM_FOR_CASH,
  trigger: RiskCheckTrigger.TRADE_INITIATION,
  correlationId: 'test',
};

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

function makeGroup(
  groupId: string,
  rules: IRiskRule[],
  weight = 1.0,
  enabled = true,
): RiskRuleGroup {
  return new RiskRuleGroup({
    groupId, displayName: groupId, description: groupId,
    rules, weight, enabled,
  });
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('GroupedRiskScoringService', () => {
  // ─── Basic scoring ────────────────────────────────────────────────────

  describe('basic scoring', () => {
    it('returns zero score with no groups', () => {
      const service = new GroupedRiskScoringService([]);
      const result  = service.evaluate(REQ);
      expect(result.score.score).toBe(0);
      expect(result.groupResults).toHaveLength(0);
    });

    it('scores a single FLAG at default 20 points', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('g1', [stub('a', 'FLAG')]),
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(20);
    });

    it('scores a single BLOCK at default 50 points', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('g1', [stub('a', 'BLOCK')]),
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(50);
    });
  });

  // ─── Multi-group aggregation ──────────────────────────────────────────

  describe('multi-group aggregation', () => {
    it('sums contributions across groups', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('account-risk',  [stub('a', 'FLAG')]),  // 20
        makeGroup('amount-risk',   [stub('b', 'FLAG')]),  // 20
        makeGroup('new-user-risk', [stub('c', 'FLAG')]),  // 20
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(60);
      expect(result.score.level).toBe(RiskLevel.HIGH);
    });

    it('preserves per-group results', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('g1', [stub('a', 'FLAG')]),
        makeGroup('g2', [stub('b', 'SKIP')]),
      ]);
      const result = service.evaluate(REQ);
      expect(result.groupResults).toHaveLength(2);
      expect(result.groupResults[0].groupId).toBe('g1');
      expect(result.groupResults[0].summary.flags).toBe(1);
      expect(result.groupResults[1].groupId).toBe('g2');
      expect(result.groupResults[1].summary.skips).toBe(1);
    });
  });

  // ─── Weight multiplier ────────────────────────────────────────────────

  describe('weight multiplier', () => {
    it('amplifies points by group weight', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('high-priority', [stub('a', 'FLAG')], 2.0),  // 20 × 2.0 = 40
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(40);
    });

    it('dampens points by group weight < 1', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('low-priority', [stub('a', 'FLAG')], 0.5),  // 20 × 0.5 = 10
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(10);
    });

    it('rounds weighted points', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('g1', [stub('a', 'FLAG')], 1.3),  // 20 × 1.3 = 26
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(26);
    });

    it('different groups can have different weights', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('critical', [stub('a', 'FLAG')], 2.0),  // 40
        makeGroup('normal',   [stub('b', 'FLAG')], 1.0),  // 20
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(60);
    });
  });

  // ─── Disabled groups ──────────────────────────────────────────────────

  describe('disabled groups', () => {
    it('skips disabled groups entirely', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('enabled',  [stub('a', 'FLAG')], 1.0, true),   // 20
        makeGroup('disabled', [stub('b', 'BLOCK')], 1.0, false), // skipped
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(20);
      expect(result.groupResults[1].evaluated).toBe(false);
    });

    it('disabled group contributes no points', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('off', [stub('a', 'BLOCK'), stub('b', 'BLOCK')], 1.0, false),
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(0);
    });
  });

  // ─── Contribution ruleId format ───────────────────────────────────────

  describe('contribution ruleId format', () => {
    it('prefixes contributions with groupId/', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('account-risk', [stub('value-check', 'FLAG')]),
      ]);
      const result = service.evaluate(REQ);
      const contrib = result.score.contributions[0];
      expect(contrib.ruleId).toBe('account-risk/value-check');
    });

    it('includes group name in description', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('account-risk', [stub('value-check', 'FLAG')]),
      ]);
      const result = service.evaluate(REQ);
      expect(result.score.contributions[0].description).toContain('account-risk');
    });
  });

  // ─── Explainability ───────────────────────────────────────────────────

  describe('explainability', () => {
    it('explain() shows weighted contributions from all groups', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('g1', [stub('a', 'FLAG', 'reason A')], 1.5),
        makeGroup('g2', [stub('b', 'BLOCK', 'reason B')]),
      ]);
      const explanation = service.evaluate(REQ).score.explain();
      expect(explanation).toContain('g1/a');
      expect(explanation).toContain('reason A');
      expect(explanation).toContain('g2/b');
      expect(explanation).toContain('reason B');
    });
  });

  // ─── Custom base points ───────────────────────────────────────────────

  describe('custom base points', () => {
    it('uses custom flag and block base points', () => {
      const service = new GroupedRiskScoringService(
        [makeGroup('g1', [stub('a', 'FLAG'), stub('b', 'BLOCK')])],
        10,  // flagPoints
        30,  // blockPoints
      );
      const result = service.evaluate(REQ);
      expect(result.score.score).toBe(40); // 10 + 30
    });
  });

  // ─── Real-world example ───────────────────────────────────────────────

  describe('real-world: four risk groups', () => {
    it('produces a combined score across all groups', () => {
      const service = new GroupedRiskScoringService([
        makeGroup('account-trading-risk', [
          stub('account-value', 'FLAG', 'High-value account'),
          stub('account-age', 'SKIP'),
        ], 1.5),
        makeGroup('high-amount-risk', [
          stub('amount-threshold', 'FLAG', 'Amount > 500K'),
        ]),
        makeGroup('new-user-risk', [
          stub('first-trade', 'FLAG', 'First trade ever'),
        ]),
        makeGroup('suspicious-behavior', [
          stub('velocity', 'SKIP'),
          stub('multi-account', 'SKIP'),
        ]),
      ]);

      const result = service.evaluate(REQ);
      // account-trading: 1 FLAG × 20 × 1.5 = 30
      // high-amount:     1 FLAG × 20 × 1.0 = 20
      // new-user:        1 FLAG × 20 × 1.0 = 20
      // suspicious:      0 active
      // Total: 70
      expect(result.score.score).toBe(70);
      expect(result.score.level).toBe(RiskLevel.HIGH);
      expect(result.groupResults).toHaveLength(4);
      expect(result.score.activeRuleCount).toBe(3);
    });
  });
});
