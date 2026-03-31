import { RiskRuleEngine }       from './RiskRuleEngine';
import { IRiskRule }             from '../rules/IRiskRule';
import { RiskRuleResult }        from '../rules/RiskRuleResult';
import { RiskDecisionType }      from '../enums/RiskDecisionType.enum';
import { RiskCheckRequest }      from '../service/RiskCheckRequest';
import { RiskCheckTrigger }      from '../enums/RiskCheckTrigger.enum';
import { TradeType }             from '../../../trade/domain/enums/TradeType.enum';
import { ExceptionUserBypassRule } from '../rules/ExceptionUserBypassRule';
import { BlockedEntityRule }       from '../rules/BlockedEntityRule';

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

/** Stub rule that always returns the given outcome. */
function stubRule(ruleId: string, outcome: RiskRuleResult): IRiskRule {
  return { ruleId, evaluate: () => outcome };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('RiskRuleEngine', () => {

  // ─── Empty / all-SKIP ────────────────────────────────────────────────────────

  describe('no rules', () => {
    it('returns ALLOW when the rule list is empty', () => {
      const engine = new RiskRuleEngine([]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.ALLOW);
    });

    it('returns an empty flags array when the rule list is empty', () => {
      const engine = new RiskRuleEngine([]);
      expect(engine.run(makeRequest()).flags).toHaveLength(0);
    });

    it('returns no reason or ruleId for implicit ALLOW', () => {
      const engine = new RiskRuleEngine([]);
      const result = engine.run(makeRequest());
      expect(result.reason).toBeUndefined();
      expect(result.ruleId).toBeUndefined();
    });
  });

  describe('all rules SKIP', () => {
    it('returns ALLOW when every rule returns SKIP', () => {
      const engine = new RiskRuleEngine([
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('r2', RiskRuleResult.skip()),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.ALLOW);
    });

    it('returns empty flags when all rules SKIP', () => {
      const engine = new RiskRuleEngine([stubRule('r1', RiskRuleResult.skip())]);
      expect(engine.run(makeRequest()).flags).toHaveLength(0);
    });
  });

  // ─── ALLOW short-circuit ──────────────────────────────────────────────────────

  describe('ALLOW short-circuit', () => {
    it('returns ALLOW when the first rule returns ALLOW', () => {
      const engine = new RiskRuleEngine([
        stubRule('bypass', RiskRuleResult.allow()),
        stubRule('block',  RiskRuleResult.block('should not fire')),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.ALLOW);
    });

    it('does not evaluate subsequent rules after ALLOW', () => {
      let secondRuleCalled = false;
      const second: IRiskRule = {
        ruleId: 'r2',
        evaluate: () => { secondRuleCalled = true; return RiskRuleResult.skip(); },
      };
      const engine = new RiskRuleEngine([
        stubRule('bypass', RiskRuleResult.allow()),
        second,
      ]);
      engine.run(makeRequest());
      expect(secondRuleCalled).toBe(false);
    });

    it('returns empty flags on ALLOW short-circuit', () => {
      const engine = new RiskRuleEngine([stubRule('bypass', RiskRuleResult.allow())]);
      expect(engine.run(makeRequest()).flags).toHaveLength(0);
    });

    it('returns no reason or ruleId on explicit ALLOW bypass', () => {
      const engine = new RiskRuleEngine([stubRule('bypass', RiskRuleResult.allow())]);
      const result = engine.run(makeRequest());
      expect(result.reason).toBeUndefined();
      expect(result.ruleId).toBeUndefined();
    });
  });

  // ─── BLOCK short-circuit ─────────────────────────────────────────────────────

  describe('BLOCK short-circuit', () => {
    it('returns BLOCK when a rule returns BLOCK', () => {
      const engine = new RiskRuleEngine([
        stubRule('blocker', RiskRuleResult.block('Test block')),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.BLOCK);
    });

    it('forwards the BLOCK reason', () => {
      const engine = new RiskRuleEngine([
        stubRule('blocker', RiskRuleResult.block('Buyer is sanctioned')),
      ]);
      expect(engine.run(makeRequest()).reason).toBe('Buyer is sanctioned');
    });

    it('forwards the blocking ruleId', () => {
      const engine = new RiskRuleEngine([
        stubRule('my-block-rule', RiskRuleResult.block('reason')),
      ]);
      expect(engine.run(makeRequest()).ruleId).toBe('my-block-rule');
    });

    it('does not evaluate subsequent rules after BLOCK', () => {
      let thirdRuleCalled = false;
      const third: IRiskRule = {
        ruleId: 'r3',
        evaluate: () => { thirdRuleCalled = true; return RiskRuleResult.skip(); },
      };
      const engine = new RiskRuleEngine([
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('blocker', RiskRuleResult.block('stop')),
        third,
      ]);
      engine.run(makeRequest());
      expect(thirdRuleCalled).toBe(false);
    });

    it('includes flags collected before the BLOCK', () => {
      const engine = new RiskRuleEngine([
        stubRule('flag-rule',  RiskRuleResult.flag('Velocity flag')),
        stubRule('block-rule', RiskRuleResult.block('Hard stop')),
      ]);
      const result = engine.run(makeRequest());
      expect(result.decision).toBe(RiskDecisionType.BLOCK);
      expect(result.flags).toHaveLength(1);
      expect(result.flags[0].ruleId).toBe('flag-rule');
    });
  });

  // ─── FLAG collection ──────────────────────────────────────────────────────────

  describe('FLAG collection', () => {
    it('returns FLAG when a rule returns FLAG and no BLOCK fires', () => {
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('Suspicious velocity')),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.FLAG);
    });

    it('forwards the FLAG reason from the first flag', () => {
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('First flag reason')),
      ]);
      expect(engine.run(makeRequest()).reason).toBe('First flag reason');
    });

    it('forwards the FLAG ruleId from the first flag', () => {
      const engine = new RiskRuleEngine([
        stubRule('first-flagger',  RiskRuleResult.flag('first')),
        stubRule('second-flagger', RiskRuleResult.flag('second')),
      ]);
      const result = engine.run(makeRequest());
      expect(result.ruleId).toBe('first-flagger');
    });

    it('collects ALL flags in the flags array', () => {
      const engine = new RiskRuleEngine([
        stubRule('f1', RiskRuleResult.flag('reason-1')),
        stubRule('f2', RiskRuleResult.flag('reason-2')),
        stubRule('f3', RiskRuleResult.flag('reason-3')),
      ]);
      const result = engine.run(makeRequest());
      expect(result.flags).toHaveLength(3);
    });

    it('flags array preserves evaluation order', () => {
      const engine = new RiskRuleEngine([
        stubRule('f1', RiskRuleResult.flag('alpha')),
        stubRule('f2', RiskRuleResult.flag('beta')),
      ]);
      const { flags } = engine.run(makeRequest());
      expect(flags[0].ruleId).toBe('f1');
      expect(flags[1].ruleId).toBe('f2');
    });

    it('each flag entry contains ruleId and reason', () => {
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('High amount detected')),
      ]);
      const { flags } = engine.run(makeRequest());
      expect(flags[0]).toEqual({ ruleId: 'flagger', reason: 'High amount detected' });
    });

    it('continues evaluating after FLAG (does not short-circuit)', () => {
      let thirdCalled = false;
      const third: IRiskRule = {
        ruleId: 'r3',
        evaluate: () => { thirdCalled = true; return RiskRuleResult.skip(); },
      };
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('flag')),
        third,
      ]);
      engine.run(makeRequest());
      expect(thirdCalled).toBe(true);
    });
  });

  // ─── BLOCK overrides FLAG ────────────────────────────────────────────────────

  describe('BLOCK overrides preceding FLAG', () => {
    it('returns BLOCK when BLOCK fires after FLAG', () => {
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('suspicious')),
        stubRule('blocker', RiskRuleResult.block('confirmed bad')),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.BLOCK);
    });

    it('BLOCK reason and ruleId come from the blocking rule, not the flag', () => {
      const engine = new RiskRuleEngine([
        stubRule('flagger', RiskRuleResult.flag('suspicious')),
        stubRule('blocker', RiskRuleResult.block('confirmed bad')),
      ]);
      const result = engine.run(makeRequest());
      expect(result.reason).toBe('confirmed bad');
      expect(result.ruleId).toBe('blocker');
    });

    it('flags collected before BLOCK are still available in result.flags', () => {
      const engine = new RiskRuleEngine([
        stubRule('f1', RiskRuleResult.flag('soft signal')),
        stubRule('f2', RiskRuleResult.flag('another signal')),
        stubRule('b1', RiskRuleResult.block('hard stop')),
      ]);
      const result = engine.run(makeRequest());
      expect(result.flags).toHaveLength(2);
    });
  });

  // ─── Rule ordering ───────────────────────────────────────────────────────────

  describe('rule ordering', () => {
    it('first ALLOW wins over later BLOCK', () => {
      const engine = new RiskRuleEngine([
        stubRule('bypass', RiskRuleResult.allow()),
        stubRule('blocker', RiskRuleResult.block('blocked')),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.ALLOW);
    });

    it('BLOCK wins over all subsequent rules regardless of their outcome', () => {
      const engine = new RiskRuleEngine([
        stubRule('blocker', RiskRuleResult.block('blocked')),
        stubRule('bypass',  RiskRuleResult.allow()),
      ]);
      expect(engine.run(makeRequest()).decision).toBe(RiskDecisionType.BLOCK);
    });
  });

  // ─── Integration with real rules ─────────────────────────────────────────────

  describe('integration with ExceptionUserBypassRule + BlockedEntityRule', () => {
    const BUYER    = 'buyer-001';
    const SELLER   = 'seller-001';
    const VIP      = 'vip-buyer';
    const BAD_USER = 'bad-actor';

    it('ALLOW for VIP buyer (bypass fires before blocker)', () => {
      const engine = new RiskRuleEngine([
        new ExceptionUserBypassRule(new Set([VIP])),
        new BlockedEntityRule(new Set([VIP]), new Set()),
      ]);
      const result = engine.run(makeRequest({ buyerId: VIP }));
      expect(result.decision).toBe(RiskDecisionType.ALLOW);
    });

    it('BLOCK for bad actor buyer', () => {
      const engine = new RiskRuleEngine([
        new ExceptionUserBypassRule(new Set()),
        new BlockedEntityRule(new Set([BAD_USER]), new Set()),
      ]);
      const result = engine.run(makeRequest({ buyerId: BAD_USER }));
      expect(result.decision).toBe(RiskDecisionType.BLOCK);
      expect(result.ruleId).toBe('blocked-entity');
    });

    it('ALLOW for clean buyer and seller', () => {
      const engine = new RiskRuleEngine([
        new ExceptionUserBypassRule(new Set()),
        new BlockedEntityRule(new Set(), new Set()),
      ]);
      const result = engine.run(makeRequest({ buyerId: BUYER, sellerId: SELLER }));
      expect(result.decision).toBe(RiskDecisionType.ALLOW);
    });
  });
});
