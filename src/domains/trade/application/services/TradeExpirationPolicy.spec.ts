/**
 * TradeExpirationPolicy — unit tests.
 *
 * ─── What is being tested ──────────────────────────────────────────────────────
 *
 *   The policy is stateless and performs no I/O, so tests are deterministic and
 *   need no test doubles.
 *
 *   Groups:
 *     1. computeExpiresAt — deadline arithmetic with configurable window.
 *     2. isExpired        — boundary conditions: before, at, after deadline;
 *                           trades with no expiresAt; injected asOf timestamps.
 *     3. isExpirable      — state eligibility (EXPIRABLE_STATES vs. others).
 *     4. paymentWindowMs  — accessor reflects the configured window.
 *     5. Default window   — PAYMENT_WINDOW_MS constant value is 30 minutes.
 */

import { Trade }      from '../../domain/entities/Trade.entity';
import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType }  from '../../domain/enums/TradeType.enum';
import { TradeExpirationPolicy } from './TradeExpirationPolicy';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const CORR = 'corr-policy-test';

/** Build a minimal Trade reconstituted from a snapshot for testing. */
function makeTrade(state: TradeState, expiresAt?: Date): Trade {
  return Trade.reconstitute({
    id:        '00000000-0000-4000-a000-000000000001',
    buyerId:   'buyer-001',
    sellerId:  'seller-001',
    type:      TradeType.ITEM_FOR_CASH,
    state,
    version:   1,
    createdAt: new Date('2026-04-01T12:00:00.000Z'),
    updatedAt: new Date('2026-04-01T12:00:00.000Z'),
    expiresAt,
  });
}

// ─── Shared instances ─────────────────────────────────────────────────────────

const defaultPolicy = new TradeExpirationPolicy(); // 30-minute window
const shortPolicy   = new TradeExpirationPolicy(5 * 60 * 1_000); // 5-minute window

// ═════════════════════════════════════════════════════════════════════════════
// PAYMENT_WINDOW_MS constant
// ═════════════════════════════════════════════════════════════════════════════

describe('PAYMENT_WINDOW_MS', () => {
  it('is exactly 30 minutes (1 800 000 ms)', () => {
    expect(TradeExpirationPolicy.PAYMENT_WINDOW_MS).toBe(30 * 60 * 1_000);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// paymentWindowMs accessor
// ═════════════════════════════════════════════════════════════════════════════

describe('paymentWindowMs', () => {
  it('returns PAYMENT_WINDOW_MS for a default-constructed policy', () => {
    expect(defaultPolicy.paymentWindowMs).toBe(TradeExpirationPolicy.PAYMENT_WINDOW_MS);
  });

  it('returns the injected window when overridden in the constructor', () => {
    const policy = new TradeExpirationPolicy(60_000); // 1 minute
    expect(policy.paymentWindowMs).toBe(60_000);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// computeExpiresAt
// ═════════════════════════════════════════════════════════════════════════════

describe('computeExpiresAt', () => {
  const createdAt = new Date('2026-04-01T12:00:00.000Z');

  it('adds PAYMENT_WINDOW_MS to createdAt with the default window', () => {
    const result = defaultPolicy.computeExpiresAt(createdAt);
    expect(result.getTime()).toBe(createdAt.getTime() + TradeExpirationPolicy.PAYMENT_WINDOW_MS);
  });

  it('returns 12:30 UTC when createdAt is 12:00 UTC (30-min window)', () => {
    const result = defaultPolicy.computeExpiresAt(createdAt);
    expect(result.toISOString()).toBe('2026-04-01T12:30:00.000Z');
  });

  it('respects a custom window (5 minutes)', () => {
    const result = shortPolicy.computeExpiresAt(createdAt);
    expect(result.toISOString()).toBe('2026-04-01T12:05:00.000Z');
  });

  it('respects a very short window (1 second)', () => {
    const policy = new TradeExpirationPolicy(1_000);
    const result = policy.computeExpiresAt(createdAt);
    expect(result.getTime()).toBe(createdAt.getTime() + 1_000);
  });

  it('does not mutate the input Date', () => {
    const input = new Date('2026-04-01T12:00:00.000Z');
    const before = input.getTime();
    defaultPolicy.computeExpiresAt(input);
    expect(input.getTime()).toBe(before);
  });

  it('returns a new Date instance each call', () => {
    const a = defaultPolicy.computeExpiresAt(createdAt);
    const b = defaultPolicy.computeExpiresAt(createdAt);
    expect(a).not.toBe(b);
    expect(a.getTime()).toBe(b.getTime());
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// isExpired
// ═════════════════════════════════════════════════════════════════════════════

describe('isExpired', () => {
  const expiresAt = new Date('2026-04-01T12:30:00.000Z');

  describe('trade has no expiresAt', () => {
    it('returns false when trade.expiresAt is undefined', () => {
      const trade = makeTrade(TradeState.PENDING, undefined);
      expect(defaultPolicy.isExpired(trade, new Date('2099-01-01T00:00:00Z'))).toBe(false);
    });
  });

  describe('before the deadline', () => {
    it('returns false when asOf is 1 ms before expiresAt', () => {
      const trade = makeTrade(TradeState.PENDING, expiresAt);
      const asOf  = new Date(expiresAt.getTime() - 1);
      expect(defaultPolicy.isExpired(trade, asOf)).toBe(false);
    });

    it('returns false when asOf is 15 minutes before expiresAt', () => {
      const trade = makeTrade(TradeState.PENDING, expiresAt);
      const asOf  = new Date(expiresAt.getTime() - 15 * 60 * 1_000);
      expect(defaultPolicy.isExpired(trade, asOf)).toBe(false);
    });
  });

  describe('at the exact deadline', () => {
    it('returns true when asOf equals expiresAt exactly', () => {
      const trade = makeTrade(TradeState.PENDING, expiresAt);
      expect(defaultPolicy.isExpired(trade, new Date(expiresAt.getTime()))).toBe(true);
    });
  });

  describe('after the deadline', () => {
    it('returns true when asOf is 1 ms after expiresAt', () => {
      const trade = makeTrade(TradeState.PENDING, expiresAt);
      const asOf  = new Date(expiresAt.getTime() + 1);
      expect(defaultPolicy.isExpired(trade, asOf)).toBe(true);
    });

    it('returns true when asOf is 1 hour after expiresAt', () => {
      const trade = makeTrade(TradeState.PENDING, expiresAt);
      const asOf  = new Date(expiresAt.getTime() + 60 * 60 * 1_000);
      expect(defaultPolicy.isExpired(trade, asOf)).toBe(true);
    });
  });

  describe('default asOf (current time)', () => {
    it('returns true for an expiry far in the past', () => {
      const longPast = new Date('2000-01-01T00:00:00Z');
      const trade = makeTrade(TradeState.PENDING, longPast);
      // No asOf argument — defaults to new Date()
      expect(defaultPolicy.isExpired(trade)).toBe(true);
    });

    it('returns false for an expiry far in the future', () => {
      const farFuture = new Date('2099-01-01T00:00:00Z');
      const trade = makeTrade(TradeState.PENDING, farFuture);
      expect(defaultPolicy.isExpired(trade)).toBe(false);
    });
  });

  describe('state does not affect isExpired', () => {
    it.each([
      TradeState.PENDING,
      TradeState.IN_PAYMENT,
      TradeState.PAYMENT_FAILED,
      TradeState.IN_ESCROW,
    ])('returns true for state %s when past deadline', (state) => {
      const trade = makeTrade(state, expiresAt);
      const asOf  = new Date(expiresAt.getTime() + 1);
      expect(defaultPolicy.isExpired(trade, asOf)).toBe(true);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// isExpirable
// ═════════════════════════════════════════════════════════════════════════════

describe('isExpirable', () => {
  describe('expirable states', () => {
    it.each([
      TradeState.PENDING,
      TradeState.IN_PAYMENT,
      TradeState.PAYMENT_FAILED,
    ])('returns true for %s', (state) => {
      expect(defaultPolicy.isExpirable(makeTrade(state))).toBe(true);
    });
  });

  describe('non-expirable states', () => {
    it.each([
      TradeState.IN_ESCROW,
      TradeState.COMPLETED,
      TradeState.CANCELLED,
      TradeState.CANCELLED_EXPIRED,
      TradeState.DISPUTED,
      TradeState.SUSPENDED,
    ])('returns false for %s', (state) => {
      expect(defaultPolicy.isExpirable(makeTrade(state))).toBe(false);
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// EXPIRABLE_STATES set
// ═════════════════════════════════════════════════════════════════════════════

describe('EXPIRABLE_STATES', () => {
  it('contains exactly PENDING, IN_PAYMENT, PAYMENT_FAILED', () => {
    const set = TradeExpirationPolicy.EXPIRABLE_STATES;
    expect(set.has(TradeState.PENDING)).toBe(true);
    expect(set.has(TradeState.IN_PAYMENT)).toBe(true);
    expect(set.has(TradeState.PAYMENT_FAILED)).toBe(true);
    expect(set.size).toBe(3);
  });

  it('does not contain IN_ESCROW', () => {
    expect(TradeExpirationPolicy.EXPIRABLE_STATES.has(TradeState.IN_ESCROW)).toBe(false);
  });
});
