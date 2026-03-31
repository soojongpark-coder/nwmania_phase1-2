import { BlockedUserRule }  from './BlockedUserRule';
import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { RiskCheckTrigger } from '../enums/RiskCheckTrigger.enum';
import { TradeType }        from '../../../trade/domain/enums/TradeType.enum';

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

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('BlockedUserRule', () => {

  // ─── ruleId ──────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "blocked-user"', () => {
      expect(new BlockedUserRule(new Set()).ruleId).toBe('blocked-user');
    });

    it('exposes a description', () => {
      expect(new BlockedUserRule(new Set()).description).toBeTruthy();
    });
  });

  // ─── SKIP — empty set or clean request ───────────────────────────────────────

  describe('SKIP — no bans in effect', () => {
    it('returns SKIP when the blocked set is empty', () => {
      const rule = new BlockedUserRule(new Set());
      expect(rule.evaluate(makeRequest()).type).toBe('SKIP');
    });

    it('returns SKIP when buyer and seller are not in the blocked set', () => {
      const rule = new BlockedUserRule(new Set(['other-user']));
      expect(rule.evaluate(makeRequest()).type).toBe('SKIP');
    });
  });

  // ─── BLOCK — blocked buyer ───────────────────────────────────────────────────

  describe('BLOCK — blocked buyer', () => {
    it('returns BLOCK when the buyer is blocked', () => {
      const rule = new BlockedUserRule(new Set(['buyer-001']));
      expect(rule.evaluate(makeRequest()).type).toBe('BLOCK');
    });

    it('BLOCK reason contains the buyerId', () => {
      const rule = new BlockedUserRule(new Set(['buyer-001']));
      const result = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('buyer-001');
    });

    it('BLOCK reason mentions "Buyer"', () => {
      const rule = new BlockedUserRule(new Set(['buyer-001']));
      const result = rule.evaluate(makeRequest());
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toMatch(/buyer/i);
    });

    it('blocks buyer even when seller is also blocked (buyer checked first)', () => {
      const rule = new BlockedUserRule(new Set(['buyer-001', 'seller-001']));
      const result = rule.evaluate(makeRequest());
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toMatch(/buyer/i);
    });
  });

  // ─── BLOCK — blocked seller ──────────────────────────────────────────────────

  describe('BLOCK — blocked seller', () => {
    it('returns BLOCK when the seller is blocked', () => {
      const rule = new BlockedUserRule(new Set(['seller-001']));
      expect(rule.evaluate(makeRequest()).type).toBe('BLOCK');
    });

    it('BLOCK reason contains the sellerId', () => {
      const rule = new BlockedUserRule(new Set(['seller-001']));
      const result = rule.evaluate(makeRequest({ sellerId: 'seller-001' }));
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toContain('seller-001');
    });

    it('BLOCK reason mentions "Seller"', () => {
      const rule = new BlockedUserRule(new Set(['seller-001']));
      const result = rule.evaluate(makeRequest());
      if (result.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(result.reason).toMatch(/seller/i);
    });

    it('returns SKIP when only another user is blocked', () => {
      const rule = new BlockedUserRule(new Set(['other-user']));
      expect(rule.evaluate(makeRequest()).type).toBe('SKIP');
    });
  });

  // ─── No trade type blocking ───────────────────────────────────────────────────

  describe('trade type is ignored', () => {
    it('returns SKIP regardless of tradeType — this rule is user-only', () => {
      const rule = new BlockedUserRule(new Set());
      const result = rule.evaluate(makeRequest({ tradeType: TradeType.ITEM_FOR_ITEM }));
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new BlockedUserRule(new Set(['buyer-001']));
      const req  = makeRequest();
      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });

    it('does not mutate the blocked set', () => {
      const blocked = new Set(['buyer-001']);
      const rule    = new BlockedUserRule(blocked);
      rule.evaluate(makeRequest({ buyerId: 'clean-buyer' }));
      expect(blocked.size).toBe(1);
    });
  });
});
