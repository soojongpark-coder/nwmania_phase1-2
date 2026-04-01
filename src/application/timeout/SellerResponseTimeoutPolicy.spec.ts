import { SellerResponseTimeoutPolicy } from './SellerResponseTimeoutPolicy';
import { Trade }                      from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                  from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                 from '../../domains/trade/domain/enums/TradeState.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeWaitingSeller(): Trade {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
  });
  trade.initiatePayment('seed');
  trade.markPaymentFailed('seed');
  trade.retryPayment('seed');
  trade.enterEscrow('seed');
  trade.requestSellerConfirmation('seed');
  trade.pullDomainEvents();
  return trade;
}

function makeInEscrow(): Trade {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
  });
  trade.initiatePayment('seed');
  trade.markPaymentFailed('seed');
  trade.retryPayment('seed');
  trade.enterEscrow('seed');
  trade.pullDomainEvents();
  return trade;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('SellerResponseTimeoutPolicy', () => {
  const ONE_HOUR = 60 * 60 * 1_000;
  const policy = new SellerResponseTimeoutPolicy(ONE_HOUR);

  describe('policyName', () => {
    it('returns seller_response_timeout', () => {
      expect(policy.policyName).toBe('seller_response_timeout');
    });
  });

  describe('computeDeadline()', () => {
    it('returns updatedAt + window for WAITING_SELLER trade', () => {
      const trade    = makeWaitingSeller();
      const deadline = policy.computeDeadline(trade)!;
      expect(deadline.getTime()).toBe(trade.updatedAt.getTime() + ONE_HOUR);
    });

    it('returns undefined for non-WAITING_SELLER trade', () => {
      const trade = makeInEscrow();
      expect(policy.computeDeadline(trade)).toBeUndefined();
    });
  });

  describe('check() — WAITING_SELLER', () => {
    it('returns TIMED_OUT when past deadline', () => {
      const trade = makeWaitingSeller();
      const pastDeadline = new Date(trade.updatedAt.getTime() + ONE_HOUR + 1);
      const result = policy.check(trade, pastDeadline);
      expect(result.status).toBe('TIMED_OUT');
    });

    it('returns NOT_YET when before deadline', () => {
      const trade = makeWaitingSeller();
      const beforeDeadline = new Date(trade.updatedAt.getTime() + ONE_HOUR - 1000);
      const result = policy.check(trade, beforeDeadline);
      expect(result.status).toBe('NOT_YET');
    });

    it('returns TIMED_OUT at exactly the deadline', () => {
      const trade = makeWaitingSeller();
      const exact = new Date(trade.updatedAt.getTime() + ONE_HOUR);
      const result = policy.check(trade, exact);
      expect(result.status).toBe('TIMED_OUT');
    });
  });

  describe('check() — non-eligible states', () => {
    it('returns NOT_ELIGIBLE for IN_ESCROW', () => {
      const trade = makeInEscrow();
      const result = policy.check(trade);
      expect(result.status).toBe('NOT_ELIGIBLE');
    });

    it('returns NOT_ELIGIBLE for PENDING', () => {
      const trade = Trade.create({
        buyerId: 'buyer', sellerId: 'seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
      });
      trade.pullDomainEvents();
      const result = policy.check(trade);
      expect(result.status).toBe('NOT_ELIGIBLE');
    });
  });
});
