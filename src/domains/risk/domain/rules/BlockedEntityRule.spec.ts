import { BlockedEntityRule } from './BlockedEntityRule';
import { RiskCheckRequest } from '../service/RiskCheckRequest';
import { RiskCheckTrigger } from '../enums/RiskCheckTrigger.enum';
import { TradeType } from '../../../trade/domain/enums/TradeType.enum';
import { PaymentMethod } from '../../../payment/domain/enums/PaymentMethod.enum';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeRequest(overrides: Partial<RiskCheckRequest> = {}): RiskCheckRequest {
  return {
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    tradeType:     TradeType.ITEM_FOR_CASH,
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    correlationId: 'corr-001',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.MILEAGE,
    ...overrides,
  };
}

// ─── Helper — empty-set rule (no bans in effect) ──────────────────────────────

function makeEmptyRule(): BlockedEntityRule {
  return new BlockedEntityRule(new Set(), new Set());
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('BlockedEntityRule', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // ruleId
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ruleId', () => {
    it('has the stable ruleId "blocked-entity"', () => {
      expect(makeEmptyRule().ruleId).toBe('blocked-entity');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SKIP — empty sets (no bans in effect)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('SKIP — empty sets', () => {
    it('returns SKIP when both sets are empty', () => {
      const outcome = makeEmptyRule().evaluate(makeRequest());
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // BLOCK — blocked buyer
  // ═══════════════════════════════════════════════════════════════════════════

  describe('BLOCK — blocked buyer', () => {
    it('returns BLOCK when buyerId is in the blocked users set', () => {
      const rule = new BlockedEntityRule(new Set(['buyer-001']), new Set());
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      expect(outcome.type).toBe('BLOCK');
    });

    it('BLOCK reason mentions buyer', () => {
      const rule = new BlockedEntityRule(new Set(['buyer-001']), new Set());
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toMatch(/buyer/i);
    });

    it('BLOCK reason is "Buyer account is blocked"', () => {
      const rule = new BlockedEntityRule(new Set(['buyer-bad']), new Set());
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-bad' }));
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe('Buyer account is blocked');
    });

    it('returns BLOCK for buyer even when seller is also blocked', () => {
      const rule = new BlockedEntityRule(
        new Set(['buyer-001', 'seller-001']),
        new Set(),
      );
      const outcome = rule.evaluate(makeRequest());
      expect(outcome.type).toBe('BLOCK');
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe('Buyer account is blocked');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // BLOCK — blocked seller
  // ═══════════════════════════════════════════════════════════════════════════

  describe('BLOCK — blocked seller', () => {
    it('returns BLOCK when sellerId is in the blocked users set', () => {
      const rule = new BlockedEntityRule(new Set(['seller-001']), new Set());
      const outcome = rule.evaluate(makeRequest({ sellerId: 'seller-001' }));
      expect(outcome.type).toBe('BLOCK');
    });

    it('BLOCK reason is "Seller account is blocked"', () => {
      const rule = new BlockedEntityRule(new Set(['seller-bad']), new Set());
      const outcome = rule.evaluate(makeRequest({ sellerId: 'seller-bad' }));
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe('Seller account is blocked');
    });

    it('returns SKIP for seller when only buyer is blocked (seller not in set)', () => {
      const rule = new BlockedEntityRule(new Set(['buyer-bad']), new Set());
      const outcome = rule.evaluate(
        makeRequest({ buyerId: 'clean-buyer', sellerId: 'seller-bad' }),
      );
      // buyer is not blocked; seller not in set → SKIP
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // BLOCK — blocked trade type
  // ═══════════════════════════════════════════════════════════════════════════

  describe('BLOCK — blocked trade type', () => {
    it('returns BLOCK when tradeType is in the blocked trade types set', () => {
      const rule = new BlockedEntityRule(
        new Set(),
        new Set([TradeType.ITEM_FOR_CASH]),
      );
      const outcome = rule.evaluate(makeRequest({ tradeType: TradeType.ITEM_FOR_CASH }));
      expect(outcome.type).toBe('BLOCK');
    });

    it('BLOCK reason includes the trade type name', () => {
      const rule = new BlockedEntityRule(
        new Set(),
        new Set([TradeType.ITEM_FOR_ITEM]),
      );
      const outcome = rule.evaluate(makeRequest({ tradeType: TradeType.ITEM_FOR_ITEM }));
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toContain(TradeType.ITEM_FOR_ITEM);
    });

    it('BLOCK reason format is "Trade type <X> is not permitted"', () => {
      const rule = new BlockedEntityRule(
        new Set(),
        new Set([TradeType.ITEM_FOR_CASH]),
      );
      const outcome = rule.evaluate(makeRequest({ tradeType: TradeType.ITEM_FOR_CASH }));
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe(`Trade type ${TradeType.ITEM_FOR_CASH} is not permitted`);
    });

    it('returns SKIP for an unblocked trade type', () => {
      const rule = new BlockedEntityRule(
        new Set(),
        new Set([TradeType.ITEM_FOR_ITEM]),
      );
      const outcome = rule.evaluate(makeRequest({ tradeType: TradeType.ITEM_FOR_CASH }));
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Priority: buyer > seller > tradeType
  // ═══════════════════════════════════════════════════════════════════════════

  describe('check priority: buyer > seller > tradeType', () => {
    it('blocks for buyer before checking seller', () => {
      const rule = new BlockedEntityRule(
        new Set(['buyer-001', 'seller-001']),
        new Set(),
      );
      const outcome = rule.evaluate(makeRequest());
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe('Buyer account is blocked');
    });

    it('blocks for seller before checking tradeType', () => {
      const rule = new BlockedEntityRule(
        new Set(['seller-001']),
        new Set([TradeType.ITEM_FOR_CASH]),
      );
      const outcome = rule.evaluate(makeRequest());
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toBe('Seller account is blocked');
    });

    it('falls through to tradeType block when no user is blocked', () => {
      const rule = new BlockedEntityRule(
        new Set(['other-user']),
        new Set([TradeType.ITEM_FOR_CASH]),
      );
      const outcome = rule.evaluate(makeRequest());
      if (outcome.type !== 'BLOCK') throw new Error('Expected BLOCK');
      expect(outcome.reason).toContain('Trade type');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SKIP — clean request with populated sets
  // ═══════════════════════════════════════════════════════════════════════════

  describe('SKIP — clean request', () => {
    it('returns SKIP when buyer, seller, and tradeType are all clean', () => {
      const rule = new BlockedEntityRule(
        new Set(['other-buyer', 'other-seller']),
        new Set([TradeType.ITEM_FOR_ITEM]),
      );
      const outcome = rule.evaluate(
        makeRequest({ tradeType: TradeType.ITEM_FOR_CASH }),
      );
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Pure function
  // ═══════════════════════════════════════════════════════════════════════════

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new BlockedEntityRule(new Set(['buyer-001']), new Set());
      const req  = makeRequest();

      expect(rule.evaluate(req)).toEqual(rule.evaluate(req));
    });

    it('does not mutate the input sets', () => {
      const blocked = new Set(['buyer-001']);
      const types   = new Set([TradeType.ITEM_FOR_CASH]);
      const rule    = new BlockedEntityRule(blocked, types);

      rule.evaluate(makeRequest({ buyerId: 'clean-buyer', tradeType: TradeType.ITEM_FOR_ITEM }));

      expect(blocked.size).toBe(1);
      expect(types.size).toBe(1);
    });
  });
});
