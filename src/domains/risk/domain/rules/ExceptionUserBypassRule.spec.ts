import { ExceptionUserBypassRule } from './ExceptionUserBypassRule';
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

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('ExceptionUserBypassRule', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // ruleId
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ruleId', () => {
    it('has the stable ruleId "exception-user-bypass"', () => {
      const rule = new ExceptionUserBypassRule(new Set());
      expect(rule.ruleId).toBe('exception-user-bypass');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLOW — buyer in exception set
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ALLOW — buyer in exception set', () => {
    it('returns ALLOW when buyerId is in the exception set', () => {
      const rule = new ExceptionUserBypassRule(new Set(['buyer-001']));
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      expect(outcome.type).toBe('ALLOW');
    });

    it('returns ALLOW when buyerId is in a larger exception set', () => {
      const rule = new ExceptionUserBypassRule(
        new Set(['other-user', 'buyer-001', 'yet-another']),
      );
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      expect(outcome.type).toBe('ALLOW');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLOW — seller in exception set
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ALLOW — seller in exception set', () => {
    it('returns ALLOW when sellerId is in the exception set', () => {
      const rule = new ExceptionUserBypassRule(new Set(['seller-001']));
      const outcome = rule.evaluate(makeRequest({ sellerId: 'seller-001' }));
      expect(outcome.type).toBe('ALLOW');
    });

    it('returns ALLOW when seller is in set but buyer is not', () => {
      const rule = new ExceptionUserBypassRule(new Set(['seller-vip']));
      const outcome = rule.evaluate(
        makeRequest({ buyerId: 'normal-buyer', sellerId: 'seller-vip' }),
      );
      expect(outcome.type).toBe('ALLOW');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLOW — both buyer and seller in exception set
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ALLOW — both parties in exception set', () => {
    it('returns ALLOW when both buyerId and sellerId are in the exception set', () => {
      const rule = new ExceptionUserBypassRule(new Set(['buyer-001', 'seller-001']));
      const outcome = rule.evaluate(makeRequest());
      expect(outcome.type).toBe('ALLOW');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SKIP — neither party in exception set
  // ═══════════════════════════════════════════════════════════════════════════

  describe('SKIP — neither party in exception set', () => {
    it('returns SKIP when neither buyer nor seller is in the set', () => {
      const rule = new ExceptionUserBypassRule(new Set(['unrelated-user']));
      const outcome = rule.evaluate(makeRequest());
      expect(outcome.type).toBe('SKIP');
    });

    it('returns SKIP when the exception set is empty', () => {
      const rule = new ExceptionUserBypassRule(new Set());
      const outcome = rule.evaluate(makeRequest());
      expect(outcome.type).toBe('SKIP');
    });

    it('returns SKIP for different buyerId and sellerId not in set', () => {
      const rule = new ExceptionUserBypassRule(new Set(['vip-001']));
      const outcome = rule.evaluate(
        makeRequest({ buyerId: 'buyer-xyz', sellerId: 'seller-xyz' }),
      );
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // ALLOW outcome shape (no extra fields)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('ALLOW outcome shape', () => {
    it('ALLOW outcome has only the type field', () => {
      const rule = new ExceptionUserBypassRule(new Set(['buyer-001']));
      const outcome = rule.evaluate(makeRequest());
      expect(outcome).toEqual({ type: 'ALLOW' });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Case sensitivity
  // ═══════════════════════════════════════════════════════════════════════════

  describe('case sensitivity', () => {
    it('does NOT match a buyer ID with different casing', () => {
      const rule = new ExceptionUserBypassRule(new Set(['BUYER-001']));
      const outcome = rule.evaluate(makeRequest({ buyerId: 'buyer-001' }));
      expect(outcome.type).toBe('SKIP');
    });

    it('does NOT match a seller ID with different casing', () => {
      const rule = new ExceptionUserBypassRule(new Set(['Seller-001']));
      const outcome = rule.evaluate(makeRequest({ sellerId: 'seller-001' }));
      expect(outcome.type).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Pure function — same input, same output
  // ═══════════════════════════════════════════════════════════════════════════

  describe('pure function', () => {
    it('returns the same result on repeated calls with the same input', () => {
      const rule = new ExceptionUserBypassRule(new Set(['buyer-001']));
      const req  = makeRequest();

      const first  = rule.evaluate(req);
      const second = rule.evaluate(req);

      expect(first).toEqual(second);
    });

    it('does not mutate the exception set', () => {
      const set  = new Set(['buyer-001']);
      const rule = new ExceptionUserBypassRule(set);
      rule.evaluate(makeRequest({ buyerId: 'non-member' }));
      expect(set.size).toBe(1);
    });
  });
});
