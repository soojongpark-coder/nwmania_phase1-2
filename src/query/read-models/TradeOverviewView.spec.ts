import {
  toTradeOverviewBase,
  enrichTradeOverview,
  TradePaymentOverview,
  TradeDisputeOverview,
  TradeRiskOverview,
}                       from './TradeOverviewView';
import { Trade }        from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }    from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }   from '../../domains/trade/domain/enums/TradeState.enum';

const CORR = 'test';

function makeTrade(): Trade {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  trade.pullDomainEvents();
  return trade;
}

describe('TradeOverviewView', () => {
  describe('toTradeOverviewBase()', () => {
    it('maps core trade fields', () => {
      const trade = makeTrade();
      const view  = toTradeOverviewBase(trade);

      expect(view.tradeId).toBe(trade.id.value);
      expect(view.tradeType).toBe(TradeType.ITEM_FOR_CASH);
      expect(view.state).toBe(TradeState.PENDING);
      expect(view.buyerId).toBe('buyer');
      expect(view.sellerId).toBe('seller');
      expect(view.isTerminal).toBe(false);
    });

    it('sets all enrichment to null', () => {
      const view = toTradeOverviewBase(makeTrade());
      expect(view.payment).toBeNull();
      expect(view.dispute).toBeNull();
      expect(view.risk).toBeNull();
      expect(view.hasPayment).toBe(false);
      expect(view.hasDispute).toBe(false);
      expect(view.hasRiskFlag).toBe(false);
    });

    it('formats timestamps as ISO 8601', () => {
      const view = toTradeOverviewBase(makeTrade());
      expect(view.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe('enrichTradeOverview()', () => {
    const base = toTradeOverviewBase(makeTrade());

    const payment: TradePaymentOverview = {
      paymentId: 'pay-1', status: 'SUCCEEDED',
      method: 'MILEAGE', amount: 50_000, currency: 'KRW',
    };

    const dispute: TradeDisputeOverview = {
      disputeId: 'disp-1', state: 'UNDER_REVIEW',
      raisedBy: 'buyer', reason: 'ITEM_NOT_DELIVERED', assignedTo: 'admin_1',
    };

    const risk: TradeRiskOverview = {
      decision: 'FLAG', score: 35, level: 'MEDIUM', reason: 'Elevated velocity',
    };

    it('adds payment enrichment', () => {
      const enriched = enrichTradeOverview(base, { payment });
      expect(enriched.payment).toEqual(payment);
      expect(enriched.hasPayment).toBe(true);
    });

    it('adds dispute enrichment', () => {
      const enriched = enrichTradeOverview(base, { dispute });
      expect(enriched.dispute).toEqual(dispute);
      expect(enriched.hasDispute).toBe(true);
    });

    it('adds risk enrichment and sets hasRiskFlag for non-ALLOW', () => {
      const enriched = enrichTradeOverview(base, { risk });
      expect(enriched.risk).toEqual(risk);
      expect(enriched.hasRiskFlag).toBe(true);
    });

    it('hasRiskFlag is false for ALLOW risk', () => {
      const allowRisk: TradeRiskOverview = {
        decision: 'ALLOW', score: 0, level: 'LOW', reason: null,
      };
      const enriched = enrichTradeOverview(base, { risk: allowRisk });
      expect(enriched.hasRiskFlag).toBe(false);
    });

    it('combines all enrichments', () => {
      const enriched = enrichTradeOverview(base, { payment, dispute, risk });
      expect(enriched.hasPayment).toBe(true);
      expect(enriched.hasDispute).toBe(true);
      expect(enriched.hasRiskFlag).toBe(true);
    });

    it('does not mutate the base view', () => {
      enrichTradeOverview(base, { payment });
      expect(base.payment).toBeNull();
      expect(base.hasPayment).toBe(false);
    });

    it('leaves unset enrichments as null', () => {
      const enriched = enrichTradeOverview(base, { payment });
      expect(enriched.dispute).toBeNull();
      expect(enriched.risk).toBeNull();
    });

    it('is JSON-serialisable', () => {
      const enriched = enrichTradeOverview(base, { payment, dispute, risk });
      const json = JSON.parse(JSON.stringify(enriched));
      expect(json.payment.paymentId).toBe('pay-1');
    });
  });
});
