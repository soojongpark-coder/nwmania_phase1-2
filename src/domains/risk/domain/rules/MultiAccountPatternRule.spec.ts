import { MultiAccountPatternRule } from './MultiAccountPatternRule';
import { RiskCheckRequest }        from '../service/RiskCheckRequest';
import { RiskCheckTrigger }        from '../enums/RiskCheckTrigger.enum';
import { TradeType }               from '../../../trade/domain/enums/TradeType.enum';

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

describe('MultiAccountPatternRule', () => {
  const rule = new MultiAccountPatternRule(3, 5);

  describe('ruleId', () => {
    it('has stable ruleId', () => {
      expect(rule.ruleId).toBe('multi-account-pattern');
    });

    it('exposes description', () => {
      expect(rule.description).toBeTruthy();
    });
  });

  describe('constructor', () => {
    it('throws when hardLimit < softLimit', () => {
      expect(() => new MultiAccountPatternRule(5, 3)).toThrow();
    });

    it('accepts hardLimit === softLimit', () => {
      expect(() => new MultiAccountPatternRule(3, 3)).not.toThrow();
    });
  });

  describe('SKIP — no data or below threshold', () => {
    it('returns SKIP when buyerLinkedAccountCount is absent', () => {
      expect(rule.evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('returns SKIP when count is 0', () => {
      expect(rule.evaluate(makeRequest({ buyerLinkedAccountCount: 0 })).type).toBe('SKIP');
    });

    it('returns SKIP when count is 1', () => {
      expect(rule.evaluate(makeRequest({ buyerLinkedAccountCount: 1 })).type).toBe('SKIP');
    });

    it('returns SKIP when count is 2 (below soft limit 3)', () => {
      expect(rule.evaluate(makeRequest({ buyerLinkedAccountCount: 2 })).type).toBe('SKIP');
    });
  });

  describe('FLAG — at or above soft limit', () => {
    it('returns FLAG when count equals soft limit (3)', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 3 }));
      expect(result.type).toBe('FLAG');
    });

    it('returns FLAG when count is 4 (between soft and hard)', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 4 }));
      expect(result.type).toBe('FLAG');
    });

    it('reason contains the account count', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 4 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('4');
    });

    it('reason contains the buyer ID', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 3 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('buyer-001');
    });
  });

  describe('BLOCK — at or above hard limit', () => {
    it('returns BLOCK when count equals hard limit (5)', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 5 }));
      expect(result.type).toBe('BLOCK');
    });

    it('returns BLOCK when count exceeds hard limit', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 10 }));
      expect(result.type).toBe('BLOCK');
    });

    it('reason contains the account count and hard limit', () => {
      const result = rule.evaluate(makeRequest({ buyerLinkedAccountCount: 7 }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('7');
      expect(result.reason).toContain('5');
    });
  });

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const req = makeRequest({ buyerLinkedAccountCount: 4 });
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });

    it('does not mutate the request', () => {
      const req = makeRequest({ buyerLinkedAccountCount: 4 });
      rule.evaluate(req);
      expect(req.buyerLinkedAccountCount).toBe(4);
    });
  });
});
