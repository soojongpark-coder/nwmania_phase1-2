import { FirstTradeLimitRule } from './FirstTradeLimitRule';
import { RiskCheckRequest }    from '../service/RiskCheckRequest';
import { RiskCheckTrigger }    from '../enums/RiskCheckTrigger.enum';
import { TradeType }           from '../../../trade/domain/enums/TradeType.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const SOFT_LIMIT = 100_000;  // ₩100,000
const HARD_LIMIT = 500_000;  // ₩500,000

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

function makeRule(soft = SOFT_LIMIT, hard = HARD_LIMIT): FirstTradeLimitRule {
  return new FirstTradeLimitRule(soft, hard);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('FirstTradeLimitRule', () => {

  // ─── ruleId ──────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "first-trade-limit"', () => {
      expect(makeRule().ruleId).toBe('first-trade-limit');
    });

    it('exposes a description', () => {
      expect(makeRule().description).toBeTruthy();
    });
  });

  // ─── Constructor validation ───────────────────────────────────────────────────

  describe('constructor validation', () => {
    it('throws when hardLimit < softLimit', () => {
      expect(() => new FirstTradeLimitRule(500_000, 100_000)).toThrow();
    });

    it('does not throw when hardLimit === softLimit', () => {
      expect(() => new FirstTradeLimitRule(100_000, 100_000)).not.toThrow();
    });

    it('does not throw when hardLimit > softLimit', () => {
      expect(() => makeRule()).not.toThrow();
    });
  });

  // ─── SKIP — rule does not apply ──────────────────────────────────────────────

  describe('SKIP — rule does not apply', () => {
    it('returns SKIP when isFirstTrade is false', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: false, amount: 999_999 }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when isFirstTrade is absent', () => {
      const result = makeRule().evaluate(
        makeRequest({ amount: 999_999 }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when isFirstTrade is true but amount is absent', () => {
      const result = makeRule().evaluate(makeRequest({ isFirstTrade: true }));
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when isFirstTrade is true and amount is within soft limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: SOFT_LIMIT }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when amount is exactly the soft limit', () => {
      expect(
        makeRule().evaluate(makeRequest({ isFirstTrade: true, amount: SOFT_LIMIT })).type,
      ).toBe('SKIP');
    });
  });

  // ─── FLAG — amount exceeds soft limit ────────────────────────────────────────

  describe('FLAG — amount exceeds soft limit', () => {
    it('returns FLAG when amount is above soft limit and below hard limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: SOFT_LIMIT + 1 }),
      );
      expect(result.type).toBe('FLAG');
    });

    it('FLAG reason contains the amount', () => {
      const amount = SOFT_LIMIT + 50_000;
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount }),
      );
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain(String(amount));
    });

    it('FLAG reason contains the soft limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: SOFT_LIMIT + 1 }),
      );
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain(String(SOFT_LIMIT));
    });

    it('returns FLAG for amount exactly at hard limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: HARD_LIMIT }),
      );
      expect(result.type).toBe('FLAG');
    });
  });

  // ─── BLOCK — amount exceeds hard limit ───────────────────────────────────────

  describe('BLOCK — amount exceeds hard limit', () => {
    it('returns BLOCK when amount is above hard limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: HARD_LIMIT + 1 }),
      );
      expect(result.type).toBe('BLOCK');
    });

    it('BLOCK reason contains the amount', () => {
      const amount = HARD_LIMIT + 1_000;
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount }),
      );
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain(String(amount));
    });

    it('BLOCK reason contains the hard limit', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: true, amount: HARD_LIMIT + 1 }),
      );
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain(String(HARD_LIMIT));
    });
  });

  // ─── Non-first trades are unaffected ──────────────────────────────────────────

  describe('non-first trades are unaffected', () => {
    it('returns SKIP even for very large amounts when isFirstTrade is false', () => {
      const result = makeRule().evaluate(
        makeRequest({ isFirstTrade: false, amount: 999_999_999 }),
      );
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = makeRule();
      const req  = makeRequest({ isFirstTrade: true, amount: SOFT_LIMIT + 1 });
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });
  });
});
