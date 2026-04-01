import { TradeInactivityTimeoutPolicy } from './TradeInactivityTimeoutPolicy';
import { Trade }                       from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                   from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                  from '../../domains/trade/domain/enums/TradeState.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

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

function makeDisputed(): Trade {
  const trade = makeInEscrow();
  trade.raiseDispute('buyer', 'reason', 'seed');
  trade.pullDomainEvents();
  return trade;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('TradeInactivityTimeoutPolicy', () => {
  const TWO_DAYS = 2 * 24 * 60 * 60 * 1_000;
  const policy   = new TradeInactivityTimeoutPolicy(TWO_DAYS);

  describe('policyName', () => {
    it('returns trade_inactivity_timeout', () => {
      expect(policy.policyName).toBe('trade_inactivity_timeout');
    });
  });

  describe('check() — IN_ESCROW', () => {
    it('returns TIMED_OUT when past deadline', () => {
      const trade = makeInEscrow();
      const past  = new Date(trade.updatedAt.getTime() + TWO_DAYS + 1);
      const result = policy.check(trade, past);
      expect(result.status).toBe('TIMED_OUT');
    });

    it('returns NOT_YET when before deadline', () => {
      const trade = makeInEscrow();
      const before = new Date(trade.updatedAt.getTime() + TWO_DAYS - 1000);
      const result = policy.check(trade, before);
      expect(result.status).toBe('NOT_YET');
    });
  });

  describe('check() — DISPUTED', () => {
    it('returns TIMED_OUT when past deadline', () => {
      const trade = makeDisputed();
      const past  = new Date(trade.updatedAt.getTime() + TWO_DAYS + 1);
      const result = policy.check(trade, past);
      expect(result.status).toBe('TIMED_OUT');
    });
  });

  describe('check() — non-eligible', () => {
    it('returns NOT_ELIGIBLE for PENDING', () => {
      const trade = Trade.create({
        buyerId: 'buyer', sellerId: 'seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
      });
      trade.pullDomainEvents();
      expect(policy.check(trade).status).toBe('NOT_ELIGIBLE');
    });

    it('returns NOT_ELIGIBLE for WAITING_SELLER', () => {
      const trade = makeInEscrow();
      trade.requestSellerConfirmation('seed');
      trade.pullDomainEvents();
      expect(policy.check(trade).status).toBe('NOT_ELIGIBLE');
    });
  });

  describe('computeDeadline()', () => {
    it('returns updatedAt + window for eligible state', () => {
      const trade = makeInEscrow();
      const deadline = policy.computeDeadline(trade)!;
      expect(deadline.getTime()).toBe(trade.updatedAt.getTime() + TWO_DAYS);
    });

    it('returns undefined for non-eligible state', () => {
      const trade = Trade.create({
        buyerId: 'buyer', sellerId: 'seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
      });
      expect(policy.computeDeadline(trade)).toBeUndefined();
    });
  });
});
