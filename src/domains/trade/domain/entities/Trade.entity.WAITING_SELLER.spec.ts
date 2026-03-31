/**
 * Trade aggregate — WAITING_SELLER state machine tests.
 *
 * ─── What is being tested ──────────────────────────────────────────────────────
 *
 *   1. requestSellerConfirmation()
 *        a. IN_ESCROW → WAITING_SELLER (happy path).
 *        b. Emits TradeSellerConfirmationRequested with correct payload.
 *        c. Throws InvalidTradeTransitionException from any other state.
 *
 *   2. confirmDelivery() from WAITING_SELLER
 *        a. WAITING_SELLER → COMPLETED (happy path).
 *        b. Emits TradeCompleted.
 *
 *   3. raiseDispute() from WAITING_SELLER
 *        a. WAITING_SELLER → DISPUTED.
 *        b. Emits TradeDisputed.
 *
 *   4. cancel() from WAITING_SELLER
 *        a. WAITING_SELLER → CANCELLED (terminal).
 *        b. cancelledFromState in the event is WAITING_SELLER.
 *
 *   5. suspend() / resume() with WAITING_SELLER
 *        a. WAITING_SELLER → SUSPENDED via suspend().
 *        b. SUSPENDED → WAITING_SELLER via resume() (suspendedFromState = WAITING_SELLER).
 *        c. suspendedFromState is preserved on the entity while suspended.
 *
 *   6. isTerminal
 *        a. WAITING_SELLER is NOT terminal.
 *
 *   7. Invalid transitions FROM WAITING_SELLER
 *        a. initiatePayment() throws.
 *        b. enterEscrow() throws.
 *        c. markPaymentFailed() throws.
 *        d. expire() throws.
 *        e. requestSellerConfirmation() (re-entrant) throws.
 *
 *   8. Invalid transitions TO WAITING_SELLER
 *        a. requestSellerConfirmation() from PENDING throws.
 *        b. requestSellerConfirmation() from IN_PAYMENT throws.
 *        c. requestSellerConfirmation() from PAYMENT_FAILED throws.
 *        d. requestSellerConfirmation() from WAITING_SELLER throws.
 *        e. requestSellerConfirmation() from COMPLETED throws.
 *        f. requestSellerConfirmation() from CANCELLED throws.
 *
 *   9. reconstitute() with WAITING_SELLER state
 *        a. Restores state without emitting events.
 *        b. isTerminal is false.
 *
 * ─── Test double strategy ─────────────────────────────────────────────────────
 *
 *   Pure unit tests. No DB, no network, no DI container.
 *   Factories drive the trade to the required state via actual aggregate methods.
 */

import { Trade, CreateTradeProps } from './Trade.entity';
import { TradeState }              from '../enums/TradeState.enum';
import { TradeType }               from '../enums/TradeType.enum';
import { InvalidTradeTransitionException } from '../exceptions/InvalidTradeTransitionException';
import {
  TradeSellerConfirmationRequested,
  TradeCompleted,
  TradeDisputed,
  TradeCancelled,
  TradeSuspended,
  TradeResumed,
} from '../events/TradeEvents';

// ─── Constants ────────────────────────────────────────────────────────────────

const CORR = 'corr-waiting-seller-test';

const DEFAULT_PROPS: CreateTradeProps = {
  buyerId:       'usr_buyer',
  sellerId:      'usr_seller',
  type:          TradeType.ITEM_FOR_CASH,
  correlationId: CORR,
};

// ─── Factories ────────────────────────────────────────────────────────────────

/** PENDING trade with events drained. */
function makePendingTrade(): Trade {
  const trade = Trade.create(DEFAULT_PROPS);
  trade.pullDomainEvents();
  return trade;
}

/** IN_PAYMENT trade with events drained. */
function makeInPaymentTrade(): Trade {
  const trade = makePendingTrade();
  trade.initiatePayment(CORR);
  trade.pullDomainEvents();
  return trade;
}

/** IN_ESCROW trade with events drained. */
function makeInEscrowTrade(): Trade {
  const trade = makeInPaymentTrade();
  trade.enterEscrow(CORR);
  trade.pullDomainEvents();
  return trade;
}

/** WAITING_SELLER trade with events drained. */
function makeWaitingSellerTrade(): Trade {
  const trade = makeInEscrowTrade();
  trade.requestSellerConfirmation(CORR);
  trade.pullDomainEvents();
  return trade;
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. requestSellerConfirmation()
// ═════════════════════════════════════════════════════════════════════════════

describe('requestSellerConfirmation()', () => {
  describe('happy path — IN_ESCROW → WAITING_SELLER', () => {
    it('transitions the trade to WAITING_SELLER', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      expect(trade.state).toBe(TradeState.WAITING_SELLER);
    });

    it('is not terminal after the transition', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      expect(trade.isTerminal).toBe(false);
    });

    it('emits exactly one TradeSellerConfirmationRequested event', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      const events = trade.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(TradeSellerConfirmationRequested);
    });

    it('event carries the correct buyerId and sellerId', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      const [evt] = trade.pullDomainEvents() as TradeSellerConfirmationRequested[];
      expect(evt.buyerId).toBe('usr_buyer');
      expect(evt.sellerId).toBe('usr_seller');
    });

    it('event carries the provided correlationId', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation('my-corr-999');
      const [evt] = trade.pullDomainEvents() as TradeSellerConfirmationRequested[];
      expect(evt.correlationId).toBe('my-corr-999');
    });

    it('event aggregateId matches the trade id', () => {
      const trade = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      const [evt] = trade.pullDomainEvents();
      expect(evt.aggregateId).toBe(trade.id.value);
    });

    it('event requestedAt is a recent Date', () => {
      const before = new Date();
      const trade  = makeInEscrowTrade();
      trade.requestSellerConfirmation(CORR);
      const after  = new Date();
      const [evt]  = trade.pullDomainEvents() as TradeSellerConfirmationRequested[];
      expect(evt.requestedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
      expect(evt.requestedAt.getTime()).toBeLessThanOrEqual(after.getTime());
    });
  });

  describe('invalid source states', () => {
    it.each([
      ['PENDING',        makePendingTrade],
      ['IN_PAYMENT',     makeInPaymentTrade],
      ['PAYMENT_FAILED', () => { const t = makeInPaymentTrade(); t.markPaymentFailed(CORR); t.pullDomainEvents(); return t; }],
      ['WAITING_SELLER', makeWaitingSellerTrade],
    ])('throws InvalidTradeTransitionException from %s', (_label, makeTradeInState) => {
      const trade = makeTradeInState();
      expect(() => trade.requestSellerConfirmation(CORR)).toThrow(
        InvalidTradeTransitionException,
      );
    });

    it('throws from COMPLETED', () => {
      const trade = makeInEscrowTrade();
      trade.confirmDelivery(CORR);
      expect(() => trade.requestSellerConfirmation(CORR)).toThrow(
        InvalidTradeTransitionException,
      );
    });

    it('throws from CANCELLED', () => {
      const trade = makePendingTrade();
      trade.cancel('test', CORR);
      expect(() => trade.requestSellerConfirmation(CORR)).toThrow(
        InvalidTradeTransitionException,
      );
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. confirmDelivery() from WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('confirmDelivery() from WAITING_SELLER', () => {
  it('WAITING_SELLER → COMPLETED', () => {
    const trade = makeWaitingSellerTrade();
    trade.confirmDelivery(CORR);
    expect(trade.state).toBe(TradeState.COMPLETED);
  });

  it('is terminal after WAITING_SELLER → COMPLETED', () => {
    const trade = makeWaitingSellerTrade();
    trade.confirmDelivery(CORR);
    expect(trade.isTerminal).toBe(true);
  });

  it('emits TradeCompleted with correct buyerId and sellerId', () => {
    const trade = makeWaitingSellerTrade();
    trade.confirmDelivery(CORR);
    const [evt] = trade.pullDomainEvents() as TradeCompleted[];
    expect(evt).toBeInstanceOf(TradeCompleted);
    expect(evt.buyerId).toBe('usr_buyer');
    expect(evt.sellerId).toBe('usr_seller');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. raiseDispute() from WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('raiseDispute() from WAITING_SELLER', () => {
  it('WAITING_SELLER → DISPUTED', () => {
    const trade = makeWaitingSellerTrade();
    trade.raiseDispute('usr_buyer', 'seller not responding', CORR);
    expect(trade.state).toBe(TradeState.DISPUTED);
  });

  it('emits TradeDisputed with the correct raisedByUserId', () => {
    const trade = makeWaitingSellerTrade();
    trade.raiseDispute('usr_seller', 'item already sold', CORR);
    const [evt] = trade.pullDomainEvents() as TradeDisputed[];
    expect(evt).toBeInstanceOf(TradeDisputed);
    expect(evt.raisedByUserId).toBe('usr_seller');
    expect(evt.reason).toBe('item already sold');
  });

  it('DISPUTED → COMPLETED via confirmDelivery() (dispute resolved for buyer)', () => {
    const trade = makeWaitingSellerTrade();
    trade.raiseDispute('usr_buyer', 'test', CORR);
    trade.pullDomainEvents();
    trade.confirmDelivery(CORR);
    expect(trade.state).toBe(TradeState.COMPLETED);
  });

  it('DISPUTED → CANCELLED via cancel() (dispute resolved for seller)', () => {
    const trade = makeWaitingSellerTrade();
    trade.raiseDispute('usr_buyer', 'test', CORR);
    trade.pullDomainEvents();
    trade.cancel('admin decision', CORR);
    expect(trade.state).toBe(TradeState.CANCELLED);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. cancel() from WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('cancel() from WAITING_SELLER', () => {
  it('WAITING_SELLER → CANCELLED', () => {
    const trade = makeWaitingSellerTrade();
    trade.cancel('seller declined', CORR);
    expect(trade.state).toBe(TradeState.CANCELLED);
  });

  it('is terminal after cancellation', () => {
    const trade = makeWaitingSellerTrade();
    trade.cancel('seller declined', CORR);
    expect(trade.isTerminal).toBe(true);
  });

  it('TradeCancelled event carries cancelledFromState = WAITING_SELLER', () => {
    const trade = makeWaitingSellerTrade();
    trade.cancel('seller declined', CORR);
    const [evt] = trade.pullDomainEvents() as TradeCancelled[];
    expect(evt).toBeInstanceOf(TradeCancelled);
    expect(evt.cancelledFromState).toBe(TradeState.WAITING_SELLER);
    expect(evt.reason).toBe('seller declined');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 5. suspend() / resume() involving WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('suspend() and resume() with WAITING_SELLER', () => {
  it('WAITING_SELLER → SUSPENDED via suspend()', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    expect(trade.state).toBe(TradeState.SUSPENDED);
  });

  it('suspendedFromState is WAITING_SELLER after suspension', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    expect(trade.suspendedFromState).toBe(TradeState.WAITING_SELLER);
  });

  it('SUSPENDED → WAITING_SELLER via resume() when suspended from WAITING_SELLER', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    trade.pullDomainEvents();
    trade.resume(CORR);
    expect(trade.state).toBe(TradeState.WAITING_SELLER);
  });

  it('suspendedFromState is cleared after resume()', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    trade.pullDomainEvents();
    trade.resume(CORR);
    expect(trade.suspendedFromState).toBeUndefined();
  });

  it('emits TradeSuspended when suspending from WAITING_SELLER', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    const [evt] = trade.pullDomainEvents();
    expect(evt).toBeInstanceOf(TradeSuspended);
  });

  it('emits TradeResumed with resumedToState = WAITING_SELLER', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    trade.pullDomainEvents();
    trade.resume(CORR);
    const [evt] = trade.pullDomainEvents() as TradeResumed[];
    expect(evt).toBeInstanceOf(TradeResumed);
    expect(evt.resumedToState).toBe(TradeState.WAITING_SELLER);
  });

  it('trade can be completed after resume to WAITING_SELLER', () => {
    const trade = makeWaitingSellerTrade();
    trade.suspend('risk_flag_007', CORR);
    trade.pullDomainEvents();
    trade.resume(CORR);
    trade.pullDomainEvents();
    trade.confirmDelivery(CORR);
    expect(trade.state).toBe(TradeState.COMPLETED);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 6. isTerminal
// ═════════════════════════════════════════════════════════════════════════════

describe('isTerminal for WAITING_SELLER', () => {
  it('WAITING_SELLER is NOT a terminal state', () => {
    const trade = makeWaitingSellerTrade();
    expect(trade.isTerminal).toBe(false);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 7. Invalid transitions FROM WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('invalid transitions from WAITING_SELLER', () => {
  it('initiatePayment() throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.initiatePayment(CORR)).toThrow(InvalidTradeTransitionException);
  });

  it('enterEscrow() throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.enterEscrow(CORR)).toThrow(InvalidTradeTransitionException);
  });

  it('markPaymentFailed() throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.markPaymentFailed(CORR)).toThrow(InvalidTradeTransitionException);
  });

  it('retryPayment() throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.retryPayment(CORR)).toThrow(InvalidTradeTransitionException);
  });

  it('expire() throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.expire(CORR)).toThrow(InvalidTradeTransitionException);
  });

  it('requestSellerConfirmation() (re-entrant) throws', () => {
    const trade = makeWaitingSellerTrade();
    expect(() => trade.requestSellerConfirmation(CORR)).toThrow(
      InvalidTradeTransitionException,
    );
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 8. Invalid transition guard details
// ═════════════════════════════════════════════════════════════════════════════

describe('InvalidTradeTransitionException from requestSellerConfirmation()', () => {
  it('exposes fromState = IN_PAYMENT and toState = WAITING_SELLER', () => {
    const trade = makeInPaymentTrade();
    try {
      trade.requestSellerConfirmation(CORR);
      fail('Expected InvalidTradeTransitionException');
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidTradeTransitionException);
      const e = err as InvalidTradeTransitionException;
      expect(e.fromState).toBe(TradeState.IN_PAYMENT);
      expect(e.toState).toBe(TradeState.WAITING_SELLER);
      expect(e.tradeId).toBe(trade.id.value);
    }
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 9. reconstitute() with WAITING_SELLER
// ═════════════════════════════════════════════════════════════════════════════

describe('Trade.reconstitute() with WAITING_SELLER state', () => {
  it('restores the state without emitting events', () => {
    const trade = Trade.reconstitute({
      id:        '550e8400-e29b-41d4-a716-446655440099',
      buyerId:   'usr_buyer',
      sellerId:  'usr_seller',
      type:      TradeType.ITEM_FOR_CASH,
      state:     TradeState.WAITING_SELLER,
      version:   4,
      createdAt: new Date('2026-04-01T12:00:00Z'),
      updatedAt: new Date('2026-04-01T12:15:00Z'),
    });

    expect(trade.state).toBe(TradeState.WAITING_SELLER);
    expect(trade.version).toBe(4);
    expect(trade.isTerminal).toBe(false);
    expect(trade.peekDomainEvents()).toHaveLength(0);
  });

  it('can transition from reconstituted WAITING_SELLER to COMPLETED', () => {
    const trade = Trade.reconstitute({
      id:        '550e8400-e29b-41d4-a716-446655440099',
      buyerId:   'usr_buyer',
      sellerId:  'usr_seller',
      type:      TradeType.ITEM_FOR_CASH,
      state:     TradeState.WAITING_SELLER,
      version:   4,
      createdAt: new Date('2026-04-01T12:00:00Z'),
      updatedAt: new Date('2026-04-01T12:15:00Z'),
    });

    trade.confirmDelivery(CORR);
    expect(trade.state).toBe(TradeState.COMPLETED);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 10. Full extended happy path
// ═════════════════════════════════════════════════════════════════════════════

describe('full extended happy path: PENDING → … → WAITING_SELLER → COMPLETED', () => {
  it('drives through the full lifecycle without errors', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    trade.pullDomainEvents();

    trade.initiatePayment(CORR);
    expect(trade.state).toBe(TradeState.IN_PAYMENT);

    trade.enterEscrow(CORR);
    expect(trade.state).toBe(TradeState.IN_ESCROW);

    trade.requestSellerConfirmation(CORR);
    expect(trade.state).toBe(TradeState.WAITING_SELLER);

    trade.confirmDelivery(CORR);
    expect(trade.state).toBe(TradeState.COMPLETED);
    expect(trade.isTerminal).toBe(true);
  });
});
