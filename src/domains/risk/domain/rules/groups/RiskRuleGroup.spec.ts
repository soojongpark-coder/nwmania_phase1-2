import { RiskRuleGroup }    from './RiskRuleGroup';
import { IRiskRule }        from '../IRiskRule';
import { RiskCheckRequest } from '../../service/RiskCheckRequest';
import { RiskCheckTrigger } from '../../enums/RiskCheckTrigger.enum';
import { TradeType }        from '../../../../trade/domain/enums/TradeType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const BASE_REQUEST: RiskCheckRequest = {
  buyerId: 'buyer', sellerId: 'seller',
  tradeType: TradeType.ITEM_FOR_CASH,
  trigger: RiskCheckTrigger.TRADE_INITIATION,
  correlationId: 'test',
};

function stubRule(ruleId: string, outcome: 'ALLOW' | 'SKIP' | 'FLAG' | 'BLOCK', reason = 'r'): IRiskRule {
  return {
    ruleId,
    description: ruleId,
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

describe('RiskRuleGroup', () => {
  describe('construction', () => {
    it('stores group identity', () => {
      const group = new RiskRuleGroup({
        groupId: 'account-risk', displayName: 'Account Risk',
        description: 'desc', rules: [],
      });
      expect(group.groupId).toBe('account-risk');
      expect(group.displayName).toBe('Account Risk');
    });

    it('defaults weight to 1.0', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd', rules: [],
      });
      expect(group.weight).toBe(1.0);
    });

    it('defaults enabled to true', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd', rules: [],
      });
      expect(group.enabled).toBe(true);
    });

    it('accepts custom weight and enabled', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [], weight: 2.0, enabled: false,
      });
      expect(group.weight).toBe(2.0);
      expect(group.enabled).toBe(false);
    });

    it('reports ruleCount', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'SKIP'), stubRule('b', 'FLAG')],
      });
      expect(group.ruleCount).toBe(2);
    });
  });

  describe('evaluate() — enabled group', () => {
    it('evaluates all rules (no short-circuit)', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'FLAG'), stubRule('b', 'BLOCK'), stubRule('c', 'FLAG')],
      });
      const result = group.evaluate(BASE_REQUEST);

      expect(result.evaluated).toBe(true);
      expect(result.ruleResults).toHaveLength(3);
    });

    it('counts outcomes correctly', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [
          stubRule('a', 'ALLOW'),
          stubRule('b', 'SKIP'),
          stubRule('c', 'FLAG'),
          stubRule('d', 'BLOCK'),
          stubRule('e', 'FLAG'),
        ],
      });
      const result = group.evaluate(BASE_REQUEST);

      expect(result.summary.allows).toBe(1);
      expect(result.summary.skips).toBe(1);
      expect(result.summary.flags).toBe(2);
      expect(result.summary.blocks).toBe(1);
    });

    it('sets hasBlock when any rule BLOCKs', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'FLAG'), stubRule('b', 'BLOCK')],
      });
      expect(group.evaluate(BASE_REQUEST).hasBlock).toBe(true);
    });

    it('hasBlock is false when no BLOCKs', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'FLAG'), stubRule('b', 'SKIP')],
      });
      expect(group.evaluate(BASE_REQUEST).hasBlock).toBe(false);
    });

    it('preserves rule reasons', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'FLAG', 'too fast')],
      });
      const result = group.evaluate(BASE_REQUEST);
      expect(result.ruleResults[0].reason).toBe('too fast');
    });

    it('SKIP rules have no reason', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'SKIP')],
      });
      expect(group.evaluate(BASE_REQUEST).ruleResults[0].reason).toBeUndefined();
    });

    it('carries group weight in result', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [], weight: 1.5,
      });
      expect(group.evaluate(BASE_REQUEST).weight).toBe(1.5);
    });
  });

  describe('evaluate() — disabled group', () => {
    it('returns evaluated: false with empty results', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [stubRule('a', 'BLOCK')],
        enabled: false,
      });
      const result = group.evaluate(BASE_REQUEST);

      expect(result.evaluated).toBe(false);
      expect(result.ruleResults).toHaveLength(0);
      expect(result.hasBlock).toBe(false);
    });
  });

  describe('evaluate() — empty group', () => {
    it('returns evaluated: true with zero counts', () => {
      const group = new RiskRuleGroup({
        groupId: 'g', displayName: 'G', description: 'd',
        rules: [],
      });
      const result = group.evaluate(BASE_REQUEST);

      expect(result.evaluated).toBe(true);
      expect(result.ruleResults).toHaveLength(0);
      expect(result.summary).toEqual({ allows: 0, skips: 0, flags: 0, blocks: 0 });
    });
  });
});
