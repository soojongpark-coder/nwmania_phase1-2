/**
 * Trade aggregate — state machine unit tests.
 *
 * These tests have zero external dependencies: no database, no HTTP, no DI.
 * They verify:
 *   1. All valid state transitions succeed and produce the correct state.
 *   2. All illegal transitions throw InvalidTradeTransitionException.
 *   3. Terminal states reject every further transition.
 *   4. The correct domain event is emitted after each transition.
 *   5. The Trade.create() factory enforces its own invariants.
 *   6. Trade.reconstitute() restores state without emitting events.
 */
import { Trade, CreateTradeProps } from './Trade.entity';
import { TradeState } from '../enums/TradeState.enum';
import { TradeType } from '../enums/TradeType.enum';
import { InvalidTradeTransitionException } from '../exceptions/InvalidTradeTransitionException';
import {
  TradeCreated,
  TradePaymentInitiated,
  TradePaymentFailed,
  TradeEnteredEscrow,
  TradeCompleted,
  TradeCancelled,
  TradeDisputed,
  TradeSuspended,
  TradeResumed,
} from '../events/TradeEvents';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CORRELATION = 'test-correlation-id';

const DEFAULT_PROPS: CreateTradeProps = {
  buyerId: 'usr_buyer',
  sellerId: 'usr_seller',
  type: TradeType.ITEM_FOR_CASH,
  correlationId: CORRELATION,
};

/** Helper: create a fresh PENDING trade and clear its creation event. */
function makePendingTrade(): Trade {
  const trade = Trade.create(DEFAULT_PROPS);
  trade.pullDomainEvents(); // discard TradeCreated
  return trade;
}

/** Helper: drive a trade to IN_PAYMENT and clear events. */
function makeInPaymentTrade(): Trade {
  const trade = makePendingTrade();
  trade.initiatePayment(CORRELATION);
  trade.pullDomainEvents();
  return trade;
}

/** Helper: drive a trade to IN_ESCROW and clear events. */
function makeInEscrowTrade(): Trade {
  const trade = makeInPaymentTrade();
  trade.enterEscrow(CORRELATION);
  trade.pullDomainEvents();
  return trade;
}

// ─── Trade.create() ───────────────────────────────────────────────────────────

describe('Trade.create()', () => {
  it('should create a trade in PENDING state', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    expect(trade.state).toBe(TradeState.PENDING);
  });

  it('should assign the correct type, buyerId, and sellerId', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    expect(trade.type).toBe(TradeType.ITEM_FOR_CASH);
    expect(trade.buyerId).toBe('usr_buyer');
    expect(trade.sellerId).toBe('usr_seller');
  });

  it('should generate a valid UUID id', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    expect(trade.id.value).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('should emit a TradeCreated event', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    const events = trade.peekDomainEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(TradeCreated);
    const evt = events[0] as TradeCreated;
    expect(evt.buyerId).toBe('usr_buyer');
    expect(evt.sellerId).toBe('usr_seller');
    expect(evt.tradeType).toBe(TradeType.ITEM_FOR_CASH);
    expect(evt.correlationId).toBe(CORRELATION);
    expect(evt.aggregateId).toBe(trade.id.value);
  });

  it('should not be in a terminal state initially', () => {
    const trade = Trade.create(DEFAULT_PROPS);
    expect(trade.isTerminal).toBe(false);
  });

  it('should throw when buyer and seller are the same user', () => {
    expect(() =>
      Trade.create({ ...DEFAULT_PROPS, buyerId: 'usr_same', sellerId: 'usr_same' }),
    ).toThrow();
  });
});

// ─── Trade.reconstitute() ─────────────────────────────────────────────────────

describe('Trade.reconstitute()', () => {
  it('should restore state without emitting events', () => {
    const trade = Trade.reconstitute({
      id: '550e8400-e29b-41d4-a716-446655440000',
      buyerId: 'usr_buyer',
      sellerId: 'usr_seller',
      type: TradeType.ITEM_FOR_CASH,
      state: TradeState.IN_ESCROW,
      version: 3,
      createdAt: new Date('2024-01-01'),
      updatedAt: new Date('2024-01-02'),
    });

    expect(trade.state).toBe(TradeState.IN_ESCROW);
    expect(trade.version).toBe(3);
    expect(trade.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Happy path: PENDING → IN_PAYMENT → IN_ESCROW → COMPLETED ────────────────

describe('Happy path transitions', () => {
  it('PENDING → IN_PAYMENT via initiatePayment()', () => {
    const trade = makePendingTrade();
    trade.initiatePayment(CORRELATION);
    expect(trade.state).toBe(TradeState.IN_PAYMENT);
  });

  it('IN_PAYMENT → IN_ESCROW via enterEscrow()', () => {
    const trade = makeInPaymentTrade();
    trade.enterEscrow(CORRELATION);
    expect(trade.state).toBe(TradeState.IN_ESCROW);
  });

  it('IN_ESCROW → COMPLETED via confirmDelivery()', () => {
    const trade = makeInEscrowTrade();
    trade.confirmDelivery(CORRELATION);
    expect(trade.state).toBe(TradeState.COMPLETED);
    expect(trade.isTerminal).toBe(true);
  });

  it('should emit correct event types along the happy path', () => {
    const trade = makePendingTrade();

    trade.initiatePayment(CORRELATION);
    expect(trade.pullDomainEvents()[0]).toBeInstanceOf(TradePaymentInitiated);

    trade.enterEscrow(CORRELATION);
    expect(trade.pullDomainEvents()[0]).toBeInstanceOf(TradeEnteredEscrow);

    trade.confirmDelivery(CORRELATION);
    const completedEvents = trade.pullDomainEvents();
    expect(completedEvents[0]).toBeInstanceOf(TradeCompleted);
    const evt = completedEvents[0] as TradeCompleted;
    expect(evt.buyerId).toBe('usr_buyer');
    expect(evt.sellerId).toBe('usr_seller');
  });
});

// ─── Payment failure path ─────────────────────────────────────────────────────

describe('Payment failure path', () => {
  it('IN_PAYMENT → PAYMENT_FAILED via markPaymentFailed()', () => {
    const trade = makeInPaymentTrade();
    trade.markPaymentFailed(CORRELATION);
    expect(trade.state).toBe(TradeState.PAYMENT_FAILED);
  });

  it('PAYMENT_FAILED → IN_PAYMENT via retryPayment()', () => {
    const trade = makeInPaymentTrade();
    trade.markPaymentFailed(CORRELATION);
    trade.pullDomainEvents();
    trade.retryPayment(CORRELATION);
    expect(trade.state).toBe(TradeState.IN_PAYMENT);
  });

  it('should emit TradePaymentFailed then TradePaymentInitiated on retry', () => {
    const trade = makeInPaymentTrade();
    trade.markPaymentFailed(CORRELATION);
    expect(trade.pullDomainEvents()[0]).toBeInstanceOf(TradePaymentFailed);
    trade.retryPayment(CORRELATION);
    expect(trade.pullDomainEvents()[0]).toBeInstanceOf(TradePaymentInitiated);
  });

  it('PAYMENT_FAILED → CANCELLED via cancel()', () => {
    const trade = makeInPaymentTrade();
    trade.markPaymentFailed(CORRELATION);
    trade.pullDomainEvents();
    trade.cancel('retry limit exceeded', CORRELATION);
    expect(trade.state).toBe(TradeState.CANCELLED);
    expect(trade.isTerminal).toBe(true);
  });
});

// ─── Cancellation ─────────────────────────────────────────────────────────────

describe('cancel()', () => {
  const cancellableStates: [string, () => Trade][] = [
    ['PENDING',        makePendingTrade],
    ['IN_PAYMENT',     makeInPaymentTrade],
    ['IN_ESCROW',      makeInEscrowTrade],
    ['PAYMENT_FAILED', () => { const t = makeInPaymentTrade(); t.markPaymentFailed(CORRELATION); t.pullDomainEvents(); return t; }],
  ];

  it.each(cancellableStates)(
    'should allow cancellation from %s',
    (_label, makeTradeInState) => {
      const trade = makeTradeInState();
      trade.cancel('user requested', CORRELATION);
      expect(trade.state).toBe(TradeState.CANCELLED);
    },
  );

  it('should emit TradeCancelled with correct cancelledFromState', () => {
    const trade = makeInEscrowTrade();
    trade.cancel('seller request', CORRELATION);
    const events = trade.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(TradeCancelled);
    const evt = events[0] as TradeCancelled;
    expect(evt.cancelledFromState).toBe(TradeState.IN_ESCROW);
    expect(evt.reason).toBe('seller request');
  });
});

// ─── Dispute ──────────────────────────────────────────────────────────────────

describe('raiseDispute()', () => {
  it('IN_ESCROW → DISPUTED', () => {
    const trade = makeInEscrowTrade();
    trade.raiseDispute('usr_buyer', 'item not as described', CORRELATION);
    expect(trade.state).toBe(TradeState.DISPUTED);
  });

  it('should emit TradeDisputed with the correct raisedByUserId', () => {
    const trade = makeInEscrowTrade();
    trade.raiseDispute('usr_buyer', 'item not as described', CORRELATION);
    const events = trade.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(TradeDisputed);
    const evt = events[0] as TradeDisputed;
    expect(evt.raisedByUserId).toBe('usr_buyer');
    expect(evt.reason).toBe('item not as described');
  });

  it('DISPUTED → COMPLETED via confirmDelivery()', () => {
    const trade = makeInEscrowTrade();
    trade.raiseDispute('usr_buyer', 'test', CORRELATION);
    trade.pullDomainEvents();
    trade.confirmDelivery(CORRELATION);
    expect(trade.state).toBe(TradeState.COMPLETED);
  });

  it('DISPUTED → CANCELLED via cancel()', () => {
    const trade = makeInEscrowTrade();
    trade.raiseDispute('usr_buyer', 'test', CORRELATION);
    trade.pullDomainEvents();
    trade.cancel('admin decision', CORRELATION);
    expect(trade.state).toBe(TradeState.CANCELLED);
  });
});

// ─── Suspension / resumption ──────────────────────────────────────────────────

describe('suspend() and resume()', () => {
  it('PENDING → SUSPENDED via suspend()', () => {
    const trade = makePendingTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    expect(trade.state).toBe(TradeState.SUSPENDED);
    expect(trade.suspendedFromState).toBe(TradeState.PENDING);
  });

  it('IN_ESCROW → SUSPENDED via suspend()', () => {
    const trade = makeInEscrowTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    expect(trade.state).toBe(TradeState.SUSPENDED);
    expect(trade.suspendedFromState).toBe(TradeState.IN_ESCROW);
  });

  it('SUSPENDED → PENDING via resume() when suspended from PENDING', () => {
    const trade = makePendingTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    trade.pullDomainEvents();
    trade.resume(CORRELATION);
    expect(trade.state).toBe(TradeState.PENDING);
    expect(trade.suspendedFromState).toBeUndefined();
  });

  it('SUSPENDED → IN_ESCROW via resume() when suspended from IN_ESCROW', () => {
    const trade = makeInEscrowTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    trade.pullDomainEvents();
    trade.resume(CORRELATION);
    expect(trade.state).toBe(TradeState.IN_ESCROW);
  });

  it('should emit TradeSuspended on suspend()', () => {
    const trade = makePendingTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    const events = trade.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(TradeSuspended);
    const evt = events[0] as TradeSuspended;
    expect(evt.riskFlagId).toBe('risk_flag_001');
  });

  it('should emit TradeResumed on resume() with the correct resumedToState', () => {
    const trade = makeInEscrowTrade();
    trade.suspend('risk_flag_001', CORRELATION);
    trade.pullDomainEvents();
    trade.resume(CORRELATION);
    const events = trade.pullDomainEvents();
    expect(events[0]).toBeInstanceOf(TradeResumed);
    const evt = events[0] as TradeResumed;
    expect(evt.resumedToState).toBe(TradeState.IN_ESCROW);
  });
});

// ─── Invalid transition guards ────────────────────────────────────────────────

describe('InvalidTradeTransitionException — illegal transitions', () => {
  it('should throw when calling enterEscrow() from PENDING', () => {
    const trade = makePendingTrade();
    expect(() => trade.enterEscrow(CORRELATION)).toThrow(
      InvalidTradeTransitionException,
    );
  });

  it('should throw when calling confirmDelivery() from PENDING', () => {
    const trade = makePendingTrade();
    expect(() => trade.confirmDelivery(CORRELATION)).toThrow(
      InvalidTradeTransitionException,
    );
  });

  it('should throw when calling confirmDelivery() from IN_PAYMENT', () => {
    const trade = makeInPaymentTrade();
    expect(() => trade.confirmDelivery(CORRELATION)).toThrow(
      InvalidTradeTransitionException,
    );
  });

  it('should throw when calling initiatePayment() from IN_ESCROW', () => {
    const trade = makeInEscrowTrade();
    expect(() => trade.initiatePayment(CORRELATION)).toThrow(
      InvalidTradeTransitionException,
    );
  });

  it('should throw when calling raiseDispute() from PENDING', () => {
    const trade = makePendingTrade();
    expect(() =>
      trade.raiseDispute('usr_buyer', 'test', CORRELATION),
    ).toThrow(InvalidTradeTransitionException);
  });

  it('should throw when calling resume() from a non-SUSPENDED state', () => {
    const trade = makePendingTrade();
    expect(() => trade.resume(CORRELATION)).toThrow(
      InvalidTradeTransitionException,
    );
  });

  it('should expose fromState and toState on the exception', () => {
    const trade = makePendingTrade();
    try {
      trade.enterEscrow(CORRELATION);
      fail('Expected InvalidTradeTransitionException');
    } catch (err) {
      expect(err).toBeInstanceOf(InvalidTradeTransitionException);
      const e = err as InvalidTradeTransitionException;
      expect(e.fromState).toBe(TradeState.PENDING);
      expect(e.toState).toBe(TradeState.IN_ESCROW);
      expect(e.tradeId).toBe(trade.id.value);
      expect(e.code).toBe('INVALID_TRADE_TRANSITION');
      expect(e.httpStatus).toBe(422);
    }
  });
});

// ─── Terminal state guards ────────────────────────────────────────────────────

describe('Terminal state guards', () => {
  it('COMPLETED should reject all further transitions', () => {
    const trade = makeInEscrowTrade();
    trade.confirmDelivery(CORRELATION);

    expect(() => trade.initiatePayment(CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.enterEscrow(CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.cancel('test', CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.raiseDispute('usr', 'test', CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.suspend('flag', CORRELATION)).toThrow(InvalidTradeTransitionException);
  });

  it('CANCELLED should reject all further transitions', () => {
    const trade = makePendingTrade();
    trade.cancel('test', CORRELATION);

    expect(() => trade.initiatePayment(CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.enterEscrow(CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.confirmDelivery(CORRELATION)).toThrow(InvalidTradeTransitionException);
    expect(() => trade.suspend('flag', CORRELATION)).toThrow(InvalidTradeTransitionException);
  });
});

// ─── Domain event hygiene ─────────────────────────────────────────────────────

describe('Domain event hygiene', () => {
  it('pullDomainEvents() should clear the event queue', () => {
    const trade = makePendingTrade();
    trade.initiatePayment(CORRELATION);
    expect(trade.pullDomainEvents()).toHaveLength(1);
    expect(trade.pullDomainEvents()).toHaveLength(0); // cleared
  });

  it('peekDomainEvents() should NOT clear the queue', () => {
    const trade = makePendingTrade();
    trade.initiatePayment(CORRELATION);
    trade.peekDomainEvents();
    expect(trade.peekDomainEvents()).toHaveLength(1); // still there
  });

  it('every event should carry the correct aggregateId', () => {
    const trade = makePendingTrade();
    trade.initiatePayment(CORRELATION);
    const [event] = trade.pullDomainEvents();
    expect(event.aggregateId).toBe(trade.id.value);
  });

  it('every event should carry the provided correlationId', () => {
    const trade = makePendingTrade();
    trade.initiatePayment('my-correlation-123');
    const [event] = trade.pullDomainEvents();
    expect(event.correlationId).toBe('my-correlation-123');
  });

  it('reconstitute() should produce no events', () => {
    const trade = Trade.reconstitute({
      id: '550e8400-e29b-41d4-a716-446655440000',
      buyerId: 'usr_b',
      sellerId: 'usr_s',
      type: TradeType.ITEM_FOR_CASH,
      state: TradeState.IN_ESCROW,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(trade.peekDomainEvents()).toHaveLength(0);
  });
});
