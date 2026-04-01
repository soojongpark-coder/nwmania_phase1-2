import { toRiskDecisionExplanation } from './RiskDecisionExplanationReadModel';
import { createRiskDecisionLog }     from '../../domains/risk/domain/model/RiskDecisionLog';
import { RiskDecisionType }          from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger }          from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskLevel }                 from '../../domains/risk/domain/enums/RiskLevel.enum';
import { RiskScoreContribution }     from '../../domains/risk/domain/model/RiskScoreContribution';

function flag(ruleId: string, points: number, reason = 'test'): RiskScoreContribution {
  return { ruleId, description: `Desc: ${ruleId}`, points, outcome: 'FLAG', reason };
}
function block(ruleId: string, points: number, reason = 'blocked'): RiskScoreContribution {
  return { ruleId, description: `Desc: ${ruleId}`, points, outcome: 'BLOCK', reason };
}
function skip(ruleId: string): RiskScoreContribution {
  return { ruleId, description: `Desc: ${ruleId}`, points: 0, outcome: 'SKIP' };
}

const BASE = {
  correlationId: 'corr-001',
  buyerId:       'buyer-001',
  sellerId:      'seller-001',
  trigger:       RiskCheckTrigger.TRADE_INITIATION,
  tradeId:       'trade-001',
};

describe('toRiskDecisionExplanation()', () => {
  it('projects all identity and context fields', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 20, level: RiskLevel.LOW,
      contributions: [flag('a', 20, 'reason A')],
    });
    const exp = toRiskDecisionExplanation(log);

    expect(exp.logId).toBe(log.logId);
    expect(exp.correlationId).toBe('corr-001');
    expect(exp.buyerId).toBe('buyer-001');
    expect(exp.sellerId).toBe('seller-001');
    expect(exp.tradeId).toBe('trade-001');
    expect(exp.trigger).toBe(RiskCheckTrigger.TRADE_INITIATION);
  });

  it('formats decidedAt as ISO 8601', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 0, level: RiskLevel.LOW, contributions: [],
    });
    expect(toRiskDecisionExplanation(log).decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('maps decision, score, and level', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 70, level: RiskLevel.HIGH,
      contributions: [flag('a', 20), block('b', 50)],
    });
    const exp = toRiskDecisionExplanation(log);
    expect(exp.decision).toBe(RiskDecisionType.BLOCK);
    expect(exp.score).toBe(70);
    expect(exp.level).toBe(RiskLevel.HIGH);
  });

  it('sorts rules by points descending', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 70, level: RiskLevel.HIGH,
      contributions: [flag('low', 10), block('high', 50), flag('mid', 20)],
    });
    const exp = toRiskDecisionExplanation(log);
    expect(exp.rules[0].ruleId).toBe('high');
    expect(exp.rules[1].ruleId).toBe('mid');
    expect(exp.rules[2].ruleId).toBe('low');
  });

  it('includes group summaries', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 30, level: RiskLevel.MEDIUM,
      contributions: [flag('g1/a', 30)],
      groups: [{ groupId: 'g1', displayName: 'Group One', evaluated: true, weight: 1.5, flags: 1, blocks: 0 }],
    });
    const exp = toRiskDecisionExplanation(log);
    expect(exp.groups).toHaveLength(1);
    expect(exp.groups[0].groupId).toBe('g1');
    expect(exp.groups[0].displayName).toBe('Group One');
  });

  it('returns empty groups when none provided', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 0, level: RiskLevel.LOW, contributions: [],
    });
    expect(toRiskDecisionExplanation(log).groups).toEqual([]);
  });

  it('sets tradeId to null when absent', () => {
    const log = createRiskDecisionLog({
      correlationId: 'c', buyerId: 'b', sellerId: 's',
      trigger: RiskCheckTrigger.TRADE_INITIATION,
      score: 0, level: RiskLevel.LOW, contributions: [],
    });
    expect(toRiskDecisionExplanation(log).tradeId).toBeNull();
  });

  describe('explanation text', () => {
    it('includes decision, score, level in header', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 85, level: RiskLevel.CRITICAL,
        contributions: [block('a', 50, 'major'), flag('b', 35, 'minor')],
      });
      const exp = toRiskDecisionExplanation(log);
      expect(exp.explanation).toContain('BLOCK');
      expect(exp.explanation).toContain('85');
      expect(exp.explanation).toContain('CRITICAL');
    });

    it('includes primary rule info', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 50, level: RiskLevel.MEDIUM,
        contributions: [block('high-value', 50, 'Amount too high')],
      });
      const exp = toRiskDecisionExplanation(log);
      expect(exp.explanation).toContain('Primary: high-value');
      expect(exp.explanation).toContain('Amount too high');
    });

    it('includes per-rule lines with points', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 40, level: RiskLevel.MEDIUM,
        contributions: [flag('rule-a', 20, 'A'), flag('rule-b', 20, 'B')],
      });
      const exp = toRiskDecisionExplanation(log);
      expect(exp.explanation).toContain('[+20] rule-a (FLAG): A');
      expect(exp.explanation).toContain('[+20] rule-b (FLAG): B');
    });

    it('excludes SKIP rules from explanation lines', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 20, level: RiskLevel.LOW,
        contributions: [flag('active', 20), skip('inactive')],
      });
      const exp = toRiskDecisionExplanation(log);
      expect(exp.explanation).not.toContain('inactive');
    });

    it('handles zero-score with no primary rule', () => {
      const log = createRiskDecisionLog({
        ...BASE, score: 0, level: RiskLevel.LOW, contributions: [skip('a')],
      });
      const exp = toRiskDecisionExplanation(log);
      expect(exp.explanation).toContain('No primary rule');
    });
  });

  it('produces JSON-serialisable output', () => {
    const log = createRiskDecisionLog({
      ...BASE, score: 70, level: RiskLevel.HIGH,
      contributions: [flag('a', 20), block('b', 50)],
    });
    const exp  = toRiskDecisionExplanation(log);
    const json = JSON.stringify(exp);
    const parsed = JSON.parse(json);
    expect(parsed.score).toBe(70);
    expect(parsed.rules).toHaveLength(2);
  });
});
