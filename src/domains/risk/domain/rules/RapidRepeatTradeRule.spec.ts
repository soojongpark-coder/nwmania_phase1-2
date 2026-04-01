import { RapidRepeatTradeRule } from './RapidRepeatTradeRule';
import { RiskCheckRequest }    from '../service/RiskCheckRequest';
import { RiskCheckTrigger }    from '../enums/RiskCheckTrigger.enum';
import { TradeType }           from '../../../trade/domain/enums/TradeType.enum';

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

describe('RapidRepeatTradeRule', () => {
  const rule = new RapidRepeatTradeRule(5, 10);

  describe('ruleId', () => {
    it('has stable ruleId', () => {
      expect(rule.ruleId).toBe('rapid-repeat-trade');
    });
  });

  describe('constructor', () => {
    it('throws when hardLimit < softLimit', () => {
      expect(() => new RapidRepeatTradeRule(10, 5)).toThrow();
    });
  });

  describe('SKIP', () => {
    it('skips when buyerRecentTradeCount is absent', () => {
      expect(rule.evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('skips when count is 0', () => {
      expect(rule.evaluate(makeRequest({ buyerRecentTradeCount: 0 })).type).toBe('SKIP');
    });

    it('skips when count is below soft limit', () => {
      expect(rule.evaluate(makeRequest({ buyerRecentTradeCount: 4 })).type).toBe('SKIP');
    });
  });

  describe('FLAG', () => {
    it('flags at soft limit (5)', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 5 }));
      expect(result.type).toBe('FLAG');
    });

    it('flags between soft and hard limit', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 7 }));
      expect(result.type).toBe('FLAG');
    });

    it('reason includes trade count', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 7 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('7');
    });

    it('reason includes window duration', () => {
      const result = rule.evaluate(makeRequest({
        buyerRecentTradeCount: 6,
        recentTradeWindowMinutes: 30,
      }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('30 minutes');
    });

    it('defaults window to 60 minutes when not provided', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 6 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('60 minutes');
    });
  });

  describe('BLOCK', () => {
    it('blocks at hard limit (10)', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 10 }));
      expect(result.type).toBe('BLOCK');
    });

    it('blocks above hard limit', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 20 }));
      expect(result.type).toBe('BLOCK');
    });

    it('reason includes count and limit', () => {
      const result = rule.evaluate(makeRequest({ buyerRecentTradeCount: 15 }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('15');
      expect(result.reason).toContain('10');
    });
  });

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const req = makeRequest({ buyerRecentTradeCount: 7 });
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });
  });
});
