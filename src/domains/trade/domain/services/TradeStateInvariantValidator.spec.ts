import { TradeStateInvariantValidator }   from './TradeStateInvariantValidator';
import { Trade }                          from '../entities/Trade.entity';
import { TradeState }                     from '../enums/TradeState.enum';
import { TradeType }                      from '../enums/TradeType.enum';
import { InvalidTradeTransitionException } from '../exceptions/InvalidTradeTransitionException';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR = 'test';
const validator = new TradeStateInvariantValidator();

function makeTrade(): Trade {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  trade.pullDomainEvents();
  return trade;
}

function toEscrow(): Trade {
  const t = makeTrade();
  t.initiatePayment(CORR);
  t.markPaymentFailed(CORR);
  t.retryPayment(CORR);
  t.enterEscrow(CORR);
  t.pullDomainEvents();
  return t;
}

function toCompleted(): Trade {
  const t = toEscrow();
  t.confirmDelivery(CORR);
  t.pullDomainEvents();
  return t;
}

function toCancelled(): Trade {
  const t = toEscrow();
  t.cancel('reason', CORR);
  t.pullDomainEvents();
  return t;
}

function toDisputed(): Trade {
  const t = toEscrow();
  t.raiseDispute('buyer', 'issue', CORR);
  t.pullDomainEvents();
  return t;
}

function toSuspended(): Trade {
  const t = toEscrow();
  t.suspend('risk-flag', CORR);
  t.pullDomainEvents();
  return t;
}

// ─── Invariant validation tests ─────────────────────────────────────────────

describe('TradeStateInvariantValidator', () => {
  describe('valid states', () => {
    it('PENDING is valid', () => {
      expect(validator.validate(makeTrade()).isValid).toBe(true);
    });

    it('IN_ESCROW is valid', () => {
      expect(validator.validate(toEscrow()).isValid).toBe(true);
    });

    it('COMPLETED is valid', () => {
      expect(validator.validate(toCompleted()).isValid).toBe(true);
    });

    it('CANCELLED is valid', () => {
      expect(validator.validate(toCancelled()).isValid).toBe(true);
    });

    it('DISPUTED is valid', () => {
      expect(validator.validate(toDisputed()).isValid).toBe(true);
    });

    it('SUSPENDED has suspendedFromState', () => {
      const t = toSuspended();
      expect(t.suspendedFromState).toBe(TradeState.IN_ESCROW);
      expect(validator.validate(t).isValid).toBe(true);
    });
  });

  describe('buyer/seller invariant', () => {
    it('detects buyer = seller', () => {
      // Can't create with same buyer/seller via Trade.create (it guards).
      // Test validator directly with a reconstituted snapshot.
      const t = makeTrade();
      const snap = t.toSnapshot();
      const tampered = Trade.reconstitute({ ...snap, buyerId: 'same', sellerId: 'same' });

      const result = validator.validate(tampered);
      expect(result.isValid).toBe(false);
      expect(result.violations[0].code).toBe('BUYER_SELLER_SAME');
    });
  });

  describe('DISPUTED is not terminal', () => {
    it('DISPUTED trade is not terminal', () => {
      const t = toDisputed();
      expect(t.isTerminal).toBe(false);
    });
  });
});

// ─── Illegal transition enforcement tests ───────────────────────────────────

describe('Trade illegal transition enforcement', () => {
  // ─── Requirement: completed without payment approval ────────────────

  describe('cannot complete without payment (escrow)', () => {
    it('PENDING → COMPLETED is rejected', () => {
      const t = makeTrade();
      expect(() => t.confirmDelivery(CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('IN_PAYMENT → COMPLETED is rejected', () => {
      const t = makeTrade();
      t.initiatePayment(CORR);
      expect(() => t.confirmDelivery(CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('PAYMENT_FAILED → COMPLETED is rejected', () => {
      const t = makeTrade();
      t.initiatePayment(CORR);
      t.markPaymentFailed(CORR);
      expect(() => t.confirmDelivery(CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('only IN_ESCROW/WAITING_SELLER → COMPLETED is allowed', () => {
      const fromEscrow = toEscrow();
      expect(() => fromEscrow.confirmDelivery(CORR)).not.toThrow();

      const fromWaiting = toEscrow();
      fromWaiting.requestSellerConfirmation(CORR);
      expect(() => fromWaiting.confirmDelivery(CORR)).not.toThrow();
    });
  });

  // ─── Requirement: cannot cancel after completion ────────────────────

  describe('cannot cancel after completion', () => {
    it('COMPLETED → CANCELLED is rejected', () => {
      const t = toCompleted();
      expect(() => t.cancel('too late', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('COMPLETED is terminal — no transitions allowed', () => {
      const t = toCompleted();
      expect(t.isTerminal).toBe(true);
      expect(() => t.initiatePayment(CORR)).toThrow(InvalidTradeTransitionException);
      expect(() => t.enterEscrow(CORR)).toThrow(InvalidTradeTransitionException);
      expect(() => t.raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
      expect(() => t.suspend('r', CORR)).toThrow(InvalidTradeTransitionException);
      expect(() => t.expire(CORR)).toThrow(InvalidTradeTransitionException);
    });
  });

  // ─── Requirement: cannot cancel after already cancelled ─────────────

  describe('cannot cancel twice', () => {
    it('CANCELLED → CANCELLED is rejected', () => {
      const t = toCancelled();
      expect(() => t.cancel('again', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('CANCELLED_EXPIRED is also terminal', () => {
      const t = makeTrade();
      t.expire(CORR);
      expect(t.isTerminal).toBe(true);
      expect(() => t.cancel('r', CORR)).toThrow(InvalidTradeTransitionException);
    });
  });

  // ─── Requirement: dispute only from eligible states ─────────────────

  describe('dispute only from IN_ESCROW / WAITING_SELLER', () => {
    it('PENDING → DISPUTED is rejected', () => {
      expect(() => makeTrade().raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('IN_PAYMENT → DISPUTED is rejected', () => {
      const t = makeTrade();
      t.initiatePayment(CORR);
      expect(() => t.raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('PAYMENT_FAILED → DISPUTED is rejected', () => {
      const t = makeTrade();
      t.initiatePayment(CORR);
      t.markPaymentFailed(CORR);
      expect(() => t.raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('COMPLETED → DISPUTED is rejected', () => {
      expect(() => toCompleted().raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('CANCELLED → DISPUTED is rejected', () => {
      expect(() => toCancelled().raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('DISPUTED → DISPUTED is rejected (no double dispute)', () => {
      expect(() => toDisputed().raiseDispute('buyer', 'r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('IN_ESCROW → DISPUTED is allowed', () => {
      expect(() => toEscrow().raiseDispute('buyer', 'r', CORR)).not.toThrow();
    });

    it('WAITING_SELLER → DISPUTED is allowed', () => {
      const t = toEscrow();
      t.requestSellerConfirmation(CORR);
      expect(() => t.raiseDispute('buyer', 'r', CORR)).not.toThrow();
    });
  });

  // ─── No backward transitions ──────────────────────────────────────────

  describe('no backward transitions', () => {
    it('IN_ESCROW → PENDING is rejected', () => {
      expect(() => toEscrow().initiatePayment(CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('IN_ESCROW → IN_PAYMENT is rejected', () => {
      const t = toEscrow();
      expect(() => t.markPaymentFailed(CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('COMPLETED → PENDING is rejected', () => {
      expect(() => toCompleted().initiatePayment(CORR)).toThrow(InvalidTradeTransitionException);
    });
  });

  // ─── Suspend / resume constraints ─────────────────────────────────────

  describe('suspend / resume', () => {
    it('cannot suspend a terminal trade', () => {
      expect(() => toCompleted().suspend('r', CORR)).toThrow(InvalidTradeTransitionException);
      expect(() => toCancelled().suspend('r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('cannot suspend a DISPUTED trade', () => {
      expect(() => toDisputed().suspend('r', CORR)).toThrow(InvalidTradeTransitionException);
    });

    it('resume restores to the pre-suspension state', () => {
      const t = toSuspended();
      expect(t.state).toBe(TradeState.SUSPENDED);
      t.resume(CORR);
      expect(t.state).toBe(TradeState.IN_ESCROW);
    });

    it('cannot resume a non-SUSPENDED trade', () => {
      expect(() => toEscrow().resume(CORR)).toThrow(InvalidTradeTransitionException);
    });
  });

  // ─── Error traceability ───────────────────────────────────────────────

  describe('error traceability', () => {
    it('InvalidTradeTransitionException includes trade ID, from state, and to state', () => {
      const t = makeTrade();
      try {
        t.confirmDelivery(CORR);
        fail('Should have thrown');
      } catch (err) {
        expect(err).toBeInstanceOf(InvalidTradeTransitionException);
        const ite = err as InvalidTradeTransitionException;
        expect(ite.message).toContain(t.id.value);
        expect(ite.message).toContain('PENDING');
        expect(ite.message).toContain('COMPLETED');
        expect(ite.code).toBe('INVALID_TRADE_TRANSITION');
        expect(ite.httpStatus).toBe(422);
      }
    });
  });
});
