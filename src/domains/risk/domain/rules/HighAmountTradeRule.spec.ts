import { HighAmountTradeRule } from './HighAmountTradeRule';
import { RiskCheckRequest }    from '../service/RiskCheckRequest';
import { RiskCheckTrigger }    from '../enums/RiskCheckTrigger.enum';
import { TradeType }           from '../../../trade/domain/enums/TradeType.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SOFT_LIMIT = 1_000_000;   // ₩1,000,000
const HARD_LIMIT = 10_000_000;  // ₩10,000,000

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

function makeRule(soft = SOFT_LIMIT, hard = HARD_LIMIT): HighAmountTradeRule {
  return new HighAmountTradeRule(soft, hard);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('HighAmountTradeRule', () => {

  // ─── ruleId ──────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "high-amount-trade"', () => {
      expect(makeRule().ruleId).toBe('high-amount-trade');
    });

    it('exposes a description', () => {
      expect(makeRule().description).toBeTruthy();
    });
  });

  // ─── Constructor validation ───────────────────────────────────────────────────

  describe('constructor validation', () => {
    it('throws when hardLimit < softLimit', () => {
      expect(() => new HighAmountTradeRule(5_000_000, 1_000_000)).toThrow();
    });

    it('does not throw when hardLimit === softLimit', () => {
      expect(() => new HighAmountTradeRule(1_000_000, 1_000_000)).not.toThrow();
    });

    it('does not throw when hardLimit > softLimit', () => {
      expect(() => makeRule()).not.toThrow();
    });
  });

  // ─── SKIP — no amount or within limits ───────────────────────────────────────

  describe('SKIP — no opinion', () => {
    it('returns SKIP when amount is absent', () => {
      expect(makeRule().evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('returns SKIP when amount is below soft limit', () => {
      expect(
        makeRule().evaluate(makeRequest({ amount: SOFT_LIMIT - 1 })).type,
      ).toBe('SKIP');
    });

    it('returns SKIP when amount equals soft limit exactly', () => {
      expect(
        makeRule().evaluate(makeRequest({ amount: SOFT_LIMIT })).type,
      ).toBe('SKIP');
    });

    it('returns SKIP when amount is 0', () => {
      expect(makeRule().evaluate(makeRequest({ amount: 0 })).type).toBe('SKIP');
    });
  });

  // ─── FLAG — exceeds soft limit ────────────────────────────────────────────────

  describe('FLAG — amount exceeds soft limit', () => {
    it('returns FLAG when amount is above soft limit and below hard limit', () => {
      const result = makeRule().evaluate(makeRequest({ amount: SOFT_LIMIT + 1 }));
      expect(result.type).toBe('FLAG');
    });

    it('FLAG reason contains the amount', () => {
      const amount = SOFT_LIMIT + 500_000;
      const result = makeRule().evaluate(makeRequest({ amount }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain(String(amount));
    });

    it('FLAG reason contains the soft limit', () => {
      const result = makeRule().evaluate(makeRequest({ amount: SOFT_LIMIT + 1 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain(String(SOFT_LIMIT));
    });

    it('returns FLAG for amount exactly at hard limit', () => {
      const result = makeRule().evaluate(makeRequest({ amount: HARD_LIMIT }));
      expect(result.type).toBe('FLAG');
    });

    it('applies to ALL trades regardless of isFirstTrade', () => {
      const resultFirst = makeRule().evaluate(
        makeRequest({ amount: SOFT_LIMIT + 1, isFirstTrade: true }),
      );
      const resultNotFirst = makeRule().evaluate(
        makeRequest({ amount: SOFT_LIMIT + 1, isFirstTrade: false }),
      );
      expect(resultFirst.type).toBe('FLAG');
      expect(resultNotFirst.type).toBe('FLAG');
    });
  });

  // ─── BLOCK — exceeds hard limit ───────────────────────────────────────────────

  describe('BLOCK — amount exceeds hard limit', () => {
    it('returns BLOCK when amount is above hard limit', () => {
      const result = makeRule().evaluate(makeRequest({ amount: HARD_LIMIT + 1 }));
      expect(result.type).toBe('BLOCK');
    });

    it('BLOCK reason contains the amount', () => {
      const amount = HARD_LIMIT + 1_000_000;
      const result = makeRule().evaluate(makeRequest({ amount }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain(String(amount));
    });

    it('BLOCK reason contains the hard limit', () => {
      const result = makeRule().evaluate(makeRequest({ amount: HARD_LIMIT + 1 }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain(String(HARD_LIMIT));
    });

    it('applies to ALL trades regardless of isFirstTrade', () => {
      const result = makeRule().evaluate(
        makeRequest({ amount: HARD_LIMIT + 1, isFirstTrade: false }),
      );
      expect(result.type).toBe('BLOCK');
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = makeRule();
      const req  = makeRequest({ amount: SOFT_LIMIT + 1 });
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });

    it('does not mutate the request', () => {
      const rule = makeRule();
      const req  = makeRequest({ amount: SOFT_LIMIT + 1 });
      rule.evaluate(req);
      expect(req.amount).toBe(SOFT_LIMIT + 1);
    });
  });
});
