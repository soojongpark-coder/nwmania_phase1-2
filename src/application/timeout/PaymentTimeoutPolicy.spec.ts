import { PaymentTimeoutPolicy }  from './PaymentTimeoutPolicy';
import { Trade }                from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }            from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }           from '../../domains/trade/domain/enums/TradeState.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeTrade(advanceTo: TradeState = TradeState.PENDING): Trade {
  const trade = Trade.create({
    buyerId:       'buyer',
    sellerId:      'seller',
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });
  if (advanceTo === TradeState.PENDING) return trade;

  trade.initiatePayment('seed');
  if (advanceTo === TradeState.IN_PAYMENT) return trade;

  trade.markPaymentFailed('seed');
  if (advanceTo === TradeState.PAYMENT_FAILED) return trade;

  trade.retryPayment('seed');
  trade.enterEscrow('seed');
  if (advanceTo === TradeState.IN_ESCROW) return trade;

  trade.requestSellerConfirmation('seed');
  if (advanceTo === TradeState.WAITING_SELLER) return trade;

  trade.confirmDelivery('seed');
  return trade; // COMPLETED
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('PaymentTimeoutPolicy', () => {
  const FIVE_MINUTES = 5 * 60 * 1_000;
  const policy = new PaymentTimeoutPolicy(FIVE_MINUTES);

  describe('policyName', () => {
    it('returns payment_timeout', () => {
      expect(policy.policyName).toBe('payment_timeout');
    });
  });

  describe('computeDeadline()', () => {
    it('returns createdAt + window when no expiresAt on trade', () => {
      const trade    = makeTrade(TradeState.PENDING);
      const deadline = policy.computeDeadline(trade)!;
      expect(deadline.getTime()).toBe(trade.createdAt.getTime() + FIVE_MINUTES);
    });
  });

  describe('check() — eligible states', () => {
    for (const state of [TradeState.PENDING, TradeState.IN_PAYMENT, TradeState.PAYMENT_FAILED]) {
      it(`returns TIMED_OUT for ${state} trade past deadline`, () => {
        const trade = makeTrade(state);
        trade.pullDomainEvents();
        const pastDeadline = new Date(trade.createdAt.getTime() + FIVE_MINUTES + 1);
        const result = policy.check(trade, pastDeadline);
        expect(result.status).toBe('TIMED_OUT');
      });

      it(`returns NOT_YET for ${state} trade before deadline`, () => {
        const trade = makeTrade(state);
        trade.pullDomainEvents();
        const beforeDeadline = new Date(trade.createdAt.getTime() + FIVE_MINUTES - 1000);
        const result = policy.check(trade, beforeDeadline);
        expect(result.status).toBe('NOT_YET');
        if (result.status === 'NOT_YET') {
          expect(result.remainingMs).toBeGreaterThan(0);
        }
      });
    }
  });

  describe('check() — non-eligible states', () => {
    it('returns NOT_ELIGIBLE for IN_ESCROW', () => {
      const trade = makeTrade(TradeState.IN_ESCROW);
      trade.pullDomainEvents();
      const result = policy.check(trade);
      expect(result.status).toBe('NOT_ELIGIBLE');
    });

    it('returns NOT_ELIGIBLE for COMPLETED (terminal)', () => {
      const trade = makeTrade(TradeState.COMPLETED);
      trade.pullDomainEvents();
      const result = policy.check(trade);
      expect(result.status).toBe('NOT_ELIGIBLE');
    });

    it('returns NOT_ELIGIBLE for WAITING_SELLER', () => {
      const trade = makeTrade(TradeState.WAITING_SELLER);
      trade.pullDomainEvents();
      const result = policy.check(trade);
      expect(result.status).toBe('NOT_ELIGIBLE');
    });
  });

  describe('check() — boundary', () => {
    it('returns TIMED_OUT at exactly the deadline', () => {
      const trade    = makeTrade(TradeState.PENDING);
      trade.pullDomainEvents();
      const exact    = new Date(trade.createdAt.getTime() + FIVE_MINUTES);
      const result   = policy.check(trade, exact);
      expect(result.status).toBe('TIMED_OUT');
    });
  });
});
