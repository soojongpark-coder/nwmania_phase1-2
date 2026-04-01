import { createRiskDecisionLog, RiskDecisionLog } from './RiskDecisionLog';
import { RiskDecisionType }    from '../enums/RiskDecisionType.enum';
import { RiskCheckTrigger }    from '../enums/RiskCheckTrigger.enum';
import { RiskLevel }           from '../enums/RiskLevel.enum';
import { RiskScoreContribution } from './RiskScoreContribution';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function flag(ruleId: string, points: number, reason = 'test'): RiskScoreContribution {
  return { ruleId, description: ruleId, points, outcome: 'FLAG', reason };
}
function block(ruleId: string, points: number, reason = 'blocked'): RiskScoreContribution {
  return { ruleId, description: ruleId, points, outcome: 'BLOCK', reason };
}
function skip(ruleId: string): RiskScoreContribution {
  return { ruleId, description: ruleId, points: 0, outcome: 'SKIP' };
}

const BASE = {
  correlationId: 'corr-001',
  buyerId:       'buyer-001',
  sellerId:      'seller-001',
  trigger:       RiskCheckTrigger.TRADE_INITIATION,
  tradeId:       'trade-001',
};

describe('createRiskDecisionLog()', () => {
  it('generates a unique logId', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 0, level: RiskLevel.LOW, contributions: [],
    });
    expect(log.logId).toMatch(UUID_V4);
  });

  it('stores context fields', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 20, level: RiskLevel.LOW, contributions: [flag('a', 20)],
    });
    expect(log.buyerId).toBe('buyer-001');
    expect(log.sellerId).toBe('seller-001');
    expect(log.tradeId).toBe('trade-001');
    expect(log.trigger).toBe(RiskCheckTrigger.TRADE_INITIATION);
  });

  describe('decision derivation', () => {
    it('derives ALLOW when no FLAG or BLOCK', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 0, level: RiskLevel.LOW,
        contributions: [skip('a'), skip('b')],
      });
      expect(log.decision).toBe(RiskDecisionType.ALLOW);
    });

    it('derives FLAG when FLAGs present but no BLOCK', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 20, level: RiskLevel.LOW,
        contributions: [flag('a', 20)],
      });
      expect(log.decision).toBe(RiskDecisionType.FLAG);
    });

    it('derives BLOCK when any BLOCK present', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 70, level: RiskLevel.HIGH,
        contributions: [flag('a', 20), block('b', 50)],
      });
      expect(log.decision).toBe(RiskDecisionType.BLOCK);
    });
  });

  describe('primary rule', () => {
    it('selects the highest-points rule as primary', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 70, level: RiskLevel.HIGH,
        contributions: [flag('low', 10, 'minor'), block('high', 50, 'major')],
      });
      expect(log.primaryRuleId).toBe('high');
      expect(log.reason).toBe('major');
    });

    it('is undefined when all rules SKIP', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 0, level: RiskLevel.LOW,
        contributions: [skip('a')],
      });
      expect(log.primaryRuleId).toBeUndefined();
      expect(log.reason).toBeUndefined();
    });
  });

  describe('rulesFired', () => {
    it('includes all contributions', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 20, level: RiskLevel.LOW,
        contributions: [flag('a', 20), skip('b')],
      });
      expect(log.rulesFired).toHaveLength(2);
      expect(log.rulesFired[0].ruleId).toBe('a');
      expect(log.rulesFired[1].ruleId).toBe('b');
    });

    it('extracts groupId from ruleId with slash', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 30, level: RiskLevel.MEDIUM,
        contributions: [flag('account-risk/value-check', 30, 'high value')],
      });
      expect(log.rulesFired[0].groupId).toBe('account-risk');
    });

    it('groupId is undefined for ungrouped rules', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 20, level: RiskLevel.LOW,
        contributions: [flag('standalone-rule', 20)],
      });
      expect(log.rulesFired[0].groupId).toBeUndefined();
    });
  });

  describe('counts', () => {
    it('counts active rules (FLAG + BLOCK only)', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 70, level: RiskLevel.HIGH,
        contributions: [flag('a', 20), skip('b'), block('c', 50)],
      });
      expect(log.activeRuleCount).toBe(2);
    });

    it('hasBlock is true when BLOCK present', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 50, level: RiskLevel.MEDIUM,
        contributions: [block('a', 50)],
      });
      expect(log.hasBlock).toBe(true);
    });

    it('hasBlock is false with only FLAGs', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 20, level: RiskLevel.LOW,
        contributions: [flag('a', 20)],
      });
      expect(log.hasBlock).toBe(false);
    });
  });

  describe('groups', () => {
    it('includes group summaries when provided', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 30, level: RiskLevel.MEDIUM,
        contributions: [flag('g1/a', 30)],
        groups: [
          { groupId: 'g1', displayName: 'Group 1', evaluated: true, weight: 1.5, flags: 1, blocks: 0 },
        ],
      });
      expect(log.groups).toHaveLength(1);
      expect(log.groups![0].groupId).toBe('g1');
    });

    it('groups is undefined when not provided', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 0, level: RiskLevel.LOW, contributions: [],
      });
      expect(log.groups).toBeUndefined();
    });
  });

  describe('score and level', () => {
    it('stores the score and level passed in', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 85, level: RiskLevel.CRITICAL,
        contributions: [block('a', 50), flag('b', 35)],
      });
      expect(log.score).toBe(85);
      expect(log.level).toBe(RiskLevel.CRITICAL);
    });
  });
});
