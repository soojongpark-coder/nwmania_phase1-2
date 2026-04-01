import { HighValueAccountTradeRule } from './HighValueAccountTradeRule';
import { RiskCheckRequest }         from '../service/RiskCheckRequest';
import { RiskCheckTrigger }         from '../enums/RiskCheckTrigger.enum';
import { TradeType }                from '../../../trade/domain/enums/TradeType.enum';

const SOFT = 500_000;
const HARD = 5_000_000;

function makeRequest(overrides: Partial<RiskCheckRequest> = {}): RiskCheckRequest {
  return {
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    tradeType:     TradeType.ITEM_FOR_CASH,
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    correlationId: 'corr-001',
    productType:   'GAME_ACCOUNT',
    amount:        600_000,
    ...overrides,
  };
}

describe('HighValueAccountTradeRule', () => {
  const rule = new HighValueAccountTradeRule(SOFT, HARD);

  describe('ruleId', () => {
    it('has stable ruleId', () => {
      expect(rule.ruleId).toBe('high-value-account-trade');
    });

    it('exposes description', () => {
      expect(rule.description).toBeTruthy();
    });
  });

  describe('constructor', () => {
    it('throws when hardLimit < softLimit', () => {
      expect(() => new HighValueAccountTradeRule(5_000_000, 500_000)).toThrow();
    });

    it('accepts equal limits', () => {
      expect(() => new HighValueAccountTradeRule(1_000_000, 1_000_000)).not.toThrow();
    });
  });

  // ─── SKIP — not applicable ────────────────────────────────────────────

  describe('SKIP — not applicable', () => {
    it('skips for GAME_ITEM product type', () => {
      expect(rule.evaluate(makeRequest({ productType: 'GAME_ITEM' })).type).toBe('SKIP');
    });

    it('skips for GAME_CURRENCY product type', () => {
      expect(rule.evaluate(makeRequest({ productType: 'GAME_CURRENCY' })).type).toBe('SKIP');
    });

    it('skips for VOUCHER product type', () => {
      expect(rule.evaluate(makeRequest({ productType: 'VOUCHER' })).type).toBe('SKIP');
    });

    it('skips when productType is absent', () => {
      expect(rule.evaluate(makeRequest({ productType: undefined })).type).toBe('SKIP');
    });

    it('skips when amount is absent', () => {
      expect(rule.evaluate(makeRequest({ amount: undefined })).type).toBe('SKIP');
    });

    it('skips when GAME_ACCOUNT amount is at soft limit', () => {
      expect(rule.evaluate(makeRequest({ amount: SOFT })).type).toBe('SKIP');
    });

    it('skips when GAME_ACCOUNT amount is below soft limit', () => {
      expect(rule.evaluate(makeRequest({ amount: 100_000 })).type).toBe('SKIP');
    });
  });

  // ─── FLAG — between soft and hard ─────────────────────────────────────

  describe('FLAG — high-value account trade', () => {
    it('flags when amount exceeds soft limit', () => {
      const result = rule.evaluate(makeRequest({ amount: SOFT + 1 }));
      expect(result.type).toBe('FLAG');
    });

    it('flags at midpoint between soft and hard', () => {
      const result = rule.evaluate(makeRequest({ amount: 2_500_000 }));
      expect(result.type).toBe('FLAG');
    });

    it('flags at exactly hard limit', () => {
      const result = rule.evaluate(makeRequest({ amount: HARD }));
      expect(result.type).toBe('FLAG');
    });

    it('reason includes the amount', () => {
      const result = rule.evaluate(makeRequest({ amount: 1_000_000 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('1000000');
    });

    it('reason mentions GAME_ACCOUNT', () => {
      const result = rule.evaluate(makeRequest({ amount: 1_000_000 }));
      if (result.type !== 'FLAG') throw new Error('Expected FLAG');
      expect(result.reason).toContain('GAME_ACCOUNT');
    });
  });

  // ─── BLOCK — above hard limit ─────────────────────────────────────────

  describe('BLOCK — extremely high-value account trade', () => {
    it('blocks when amount exceeds hard limit', () => {
      const result = rule.evaluate(makeRequest({ amount: HARD + 1 }));
      expect(result.type).toBe('BLOCK');
    });

    it('blocks for very large amounts', () => {
      const result = rule.evaluate(makeRequest({ amount: 50_000_000 }));
      expect(result.type).toBe('BLOCK');
    });

    it('reason includes amount and hard limit', () => {
      const result = rule.evaluate(makeRequest({ amount: 10_000_000 }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('10000000');
      expect(result.reason).toContain(String(HARD));
    });

    it('reason mentions manual verification', () => {
      const result = rule.evaluate(makeRequest({ amount: HARD + 1 }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('manual verification');
    });
  });

  // ─── Product type isolation ───────────────────────────────────────────

  describe('product type isolation', () => {
    it('GAME_ITEM trade at high amount is not flagged', () => {
      const result = rule.evaluate(makeRequest({
        productType: 'GAME_ITEM',
        amount:      10_000_000,
      }));
      expect(result.type).toBe('SKIP');
    });

    it('GAME_ACCOUNT trade at same amount IS flagged', () => {
      const result = rule.evaluate(makeRequest({
        productType: 'GAME_ACCOUNT',
        amount:      1_000_000,
      }));
      expect(result.type).toBe('FLAG');
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const req = makeRequest({ amount: 1_000_000 });
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });

    it('does not mutate the request', () => {
      const req = makeRequest({ amount: 1_000_000 });
      rule.evaluate(req);
      expect(req.amount).toBe(1_000_000);
    });
  });
});
