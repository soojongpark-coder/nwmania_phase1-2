import { CompositeRiskRule } from './CompositeRiskRule';
import { IRiskRule }         from '../IRiskRule';
import { RiskRuleResult }    from '../RiskRuleResult';
import { RiskCheckRequest }  from '../../service/RiskCheckRequest';
import { RiskCheckTrigger }  from '../../enums/RiskCheckTrigger.enum';
import { TradeType }         from '../../../../trade/domain/enums/TradeType.enum';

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

function stubRule(ruleId: string, outcome: RiskRuleResult): IRiskRule {
  return { ruleId, evaluate: () => outcome };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('CompositeRiskRule', () => {

  // ─── ruleId and description ───────────────────────────────────────────────────

  describe('identity', () => {
    it('exposes the ruleId passed to the constructor', () => {
      const composite = new CompositeRiskRule('my-composite', []);
      expect(composite.ruleId).toBe('my-composite');
    });

    it('exposes the optional description', () => {
      const composite = new CompositeRiskRule(
        'my-composite',
        [],
        'FIRST_DECISIVE',
        'A test composite rule',
      );
      expect(composite.description).toBe('A test composite rule');
    });

    it('description is undefined when not supplied', () => {
      const composite = new CompositeRiskRule('c', []);
      expect(composite.description).toBeUndefined();
    });
  });

  // ─── FIRST_DECISIVE strategy ──────────────────────────────────────────────────

  describe('FIRST_DECISIVE (default strategy)', () => {
    it('returns SKIP when child list is empty', () => {
      const composite = new CompositeRiskRule('c', []);
      expect(composite.evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('returns SKIP when all children SKIP', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('r2', RiskRuleResult.skip()),
      ]);
      expect(composite.evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('returns the first non-SKIP result — ALLOW', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('r2', RiskRuleResult.allow()),
        stubRule('r3', RiskRuleResult.block('should not appear')),
      ]);
      expect(composite.evaluate(makeRequest()).type).toBe('ALLOW');
    });

    it('returns the first non-SKIP result — BLOCK', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('r2', RiskRuleResult.block('blocked')),
        stubRule('r3', RiskRuleResult.allow()),
      ]);
      const result = composite.evaluate(makeRequest());
      expect(result.type).toBe('BLOCK');
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toBe('blocked');
    });

    it('returns the first non-SKIP result — FLAG', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.flag('suspicious')),
        stubRule('r2', RiskRuleResult.block('should not appear')),
      ]);
      const result = composite.evaluate(makeRequest());
      expect(result.type).toBe('FLAG');
    });

    it('does not evaluate subsequent children after the first decisive result', () => {
      let secondCalled = false;
      const second: IRiskRule = {
        ruleId: 'r2',
        evaluate: () => { secondCalled = true; return RiskRuleResult.skip(); },
      };
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.allow()),
        second,
      ]);
      composite.evaluate(makeRequest());
      expect(secondCalled).toBe(false);
    });

    it('is the default strategy when none is provided', () => {
      // SKIP all children → result should be SKIP (not ALLOW)
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
      ]);
      expect(composite.evaluate(makeRequest()).type).toBe('SKIP');
    });
  });

  // ─── ALL_MUST_ALLOW strategy ──────────────────────────────────────────────────

  describe('ALL_MUST_ALLOW strategy', () => {
    it('returns ALLOW when all children ALLOW or SKIP', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.allow()),
        stubRule('r2', RiskRuleResult.skip()),
        stubRule('r3', RiskRuleResult.allow()),
      ], 'ALL_MUST_ALLOW');
      expect(composite.evaluate(makeRequest()).type).toBe('ALLOW');
    });

    it('returns ALLOW when child list is empty', () => {
      const composite = new CompositeRiskRule('c', [], 'ALL_MUST_ALLOW');
      expect(composite.evaluate(makeRequest()).type).toBe('ALLOW');
    });

    it('returns BLOCK on first blocking child', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.allow()),
        stubRule('r2', RiskRuleResult.block('hard stop')),
        stubRule('r3', RiskRuleResult.allow()),
      ], 'ALL_MUST_ALLOW');
      const result = composite.evaluate(makeRequest());
      expect(result.type).toBe('BLOCK');
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toBe('hard stop');
    });

    it('does not evaluate subsequent children after a BLOCK', () => {
      let thirdCalled = false;
      const third: IRiskRule = {
        ruleId: 'r3',
        evaluate: () => { thirdCalled = true; return RiskRuleResult.skip(); },
      };
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.block('stop')),
        third,
      ], 'ALL_MUST_ALLOW');
      composite.evaluate(makeRequest());
      expect(thirdCalled).toBe(false);
    });

    it('returns FLAG when a child flags and no BLOCK fires', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.allow()),
        stubRule('r2', RiskRuleResult.flag('suspicious')),
        stubRule('r3', RiskRuleResult.skip()),
      ], 'ALL_MUST_ALLOW');
      const result = composite.evaluate(makeRequest());
      expect(result.type).toBe('FLAG');
    });

    it('BLOCK overrides a FLAG in ALL_MUST_ALLOW', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.flag('soft signal')),
        stubRule('r2', RiskRuleResult.block('hard stop')),
      ], 'ALL_MUST_ALLOW');
      const result = composite.evaluate(makeRequest());
      expect(result.type).toBe('BLOCK');
    });

    it('returns ALLOW when all children SKIP (no blocker, no flag)', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
        stubRule('r2', RiskRuleResult.skip()),
      ], 'ALL_MUST_ALLOW');
      expect(composite.evaluate(makeRequest()).type).toBe('ALLOW');
    });
  });

  // ─── Composability: composite within composite ────────────────────────────────

  describe('nested composites', () => {
    it('a FIRST_DECISIVE composite can contain an ALL_MUST_ALLOW composite', () => {
      // Inner: both rules must pass. If buyerId starts with 'bad', it blocks.
      const innerComposite = new CompositeRiskRule(
        'inner',
        [
          stubRule('check-1', RiskRuleResult.skip()),
          stubRule('check-2', RiskRuleResult.allow()),
        ],
        'ALL_MUST_ALLOW',
      );

      const outer = new CompositeRiskRule(
        'outer',
        [innerComposite],
        'FIRST_DECISIVE',
      );

      expect(outer.evaluate(makeRequest()).type).toBe('ALLOW');
    });

    it('propagates BLOCK from a nested composite', () => {
      const innerBlock = new CompositeRiskRule(
        'inner',
        [stubRule('blocker', RiskRuleResult.block('inner block'))],
        'ALL_MUST_ALLOW',
      );
      const outer = new CompositeRiskRule(
        'outer',
        [innerBlock],
        'FIRST_DECISIVE',
      );
      const result = outer.evaluate(makeRequest());
      expect(result.type).toBe('BLOCK');
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls with the same input', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.block('reason')),
      ]);
      const req = makeRequest();
      expect(composite.evaluate(req)).toEqual(composite.evaluate(req));
    });

    it('does not mutate the request', () => {
      const composite = new CompositeRiskRule('c', [
        stubRule('r1', RiskRuleResult.skip()),
      ]);
      const req = makeRequest({ buyerId: 'original-buyer' });
      composite.evaluate(req);
      expect(req.buyerId).toBe('original-buyer');
    });
  });
});
