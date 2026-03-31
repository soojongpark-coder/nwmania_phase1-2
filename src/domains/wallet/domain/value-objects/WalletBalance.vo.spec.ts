/**
 * WalletBalance value object — unit tests.
 *
 * Covers:
 *   1. Construction — valid and invalid inputs.
 *   2. credit()                 — available increases.
 *   3. debit()                  — available decreases; throws on insufficient.
 *   4. reserve()                — available decreases, reserved increases.
 *   5. releaseReservation()     — reserved decreases, available increases.
 *   6. settleReservation()      — reserved decreases, available unchanged.
 *   7. total getter             — always available + reserved.
 *   8. Currency safety          — mismatched currency throws on all operations.
 *   9. Immutability             — all operations return new instances.
 */
import { WalletBalance } from './WalletBalance.vo';
import { Money } from './Money.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

const KRW = (n: number) => Money.of(n, 'KRW');
const USD = (n: number) => Money.of(n, 'USD');

// ─── Construction ─────────────────────────────────────────────────────────────

describe('WalletBalance.of — construction', () => {
  it('should create a balance with explicit available and reserved', () => {
    const b = WalletBalance.of(KRW(40_000), KRW(10_000));
    expect(b.available.amount).toBe(40_000);
    expect(b.reserved.amount).toBe(10_000);
    expect(b.total.amount).toBe(50_000);
  });

  it('should throw when available and reserved have different currencies', () => {
    expect(() => WalletBalance.of(KRW(1_000), USD(500))).toThrow(DomainInvariantException);
  });
});

describe('WalletBalance.zero', () => {
  it('should create a zero balance', () => {
    const b = WalletBalance.zero('KRW');
    expect(b.available.isZero).toBe(true);
    expect(b.reserved.isZero).toBe(true);
    expect(b.total.isZero).toBe(true);
  });
});

// ─── total ────────────────────────────────────────────────────────────────────

describe('WalletBalance#total', () => {
  it('is available + reserved', () => {
    const b = WalletBalance.of(KRW(30_000), KRW(20_000));
    expect(b.total.amount).toBe(50_000);
  });

  it('is zero when both components are zero', () => {
    expect(WalletBalance.zero('KRW').total.isZero).toBe(true);
  });
});

// ─── credit ───────────────────────────────────────────────────────────────────

describe('WalletBalance#credit', () => {
  it('should increase available balance', () => {
    const before = WalletBalance.zero('KRW');
    const after  = before.credit(KRW(10_000));
    expect(after.available.amount).toBe(10_000);
    expect(after.reserved.amount).toBe(0);
  });

  it('should not change reserved balance', () => {
    const before = WalletBalance.of(KRW(5_000), KRW(2_000));
    const after  = before.credit(KRW(3_000));
    expect(after.reserved.amount).toBe(2_000);
  });

  it('should throw on currency mismatch', () => {
    expect(() => WalletBalance.zero('KRW').credit(USD(100)))
      .toThrow(DomainInvariantException);
  });
});

// ─── debit ────────────────────────────────────────────────────────────────────

describe('WalletBalance#debit', () => {
  it('should decrease available balance', () => {
    const before = WalletBalance.of(KRW(10_000), KRW(0));
    const after  = before.debit(KRW(4_000));
    expect(after.available.amount).toBe(6_000);
    expect(after.reserved.amount).toBe(0);
  });

  it('should allow debiting the exact available amount', () => {
    const before = WalletBalance.of(KRW(5_000), KRW(0));
    const after  = before.debit(KRW(5_000));
    expect(after.available.isZero).toBe(true);
  });

  it('should throw when debit amount exceeds available', () => {
    const before = WalletBalance.of(KRW(1_000), KRW(0));
    expect(() => before.debit(KRW(2_000))).toThrow(DomainInvariantException);
  });

  it('should not allow debiting from reserved balance', () => {
    // available = 0, reserved = 10_000 — still throws
    const before = WalletBalance.of(KRW(0), KRW(10_000));
    expect(() => before.debit(KRW(1_000))).toThrow(DomainInvariantException);
  });

  it('should throw on currency mismatch', () => {
    expect(() => WalletBalance.of(KRW(5_000), KRW(0)).debit(USD(100)))
      .toThrow(DomainInvariantException);
  });
});

// ─── reserve ──────────────────────────────────────────────────────────────────

describe('WalletBalance#reserve', () => {
  it('should move amount from available to reserved', () => {
    const before = WalletBalance.of(KRW(50_000), KRW(0));
    const after  = before.reserve(KRW(10_000));
    expect(after.available.amount).toBe(40_000);
    expect(after.reserved.amount).toBe(10_000);
  });

  it('total should be unchanged after reserve', () => {
    const before = WalletBalance.of(KRW(50_000), KRW(0));
    const after  = before.reserve(KRW(10_000));
    expect(after.total.amount).toBe(before.total.amount);
  });

  it('should allow reserving the entire available amount', () => {
    const before = WalletBalance.of(KRW(5_000), KRW(0));
    const after  = before.reserve(KRW(5_000));
    expect(after.available.isZero).toBe(true);
    expect(after.reserved.amount).toBe(5_000);
  });

  it('should throw when reserve amount exceeds available', () => {
    const before = WalletBalance.of(KRW(1_000), KRW(0));
    expect(() => before.reserve(KRW(2_000))).toThrow(DomainInvariantException);
  });

  it('should throw on currency mismatch', () => {
    expect(() => WalletBalance.zero('KRW').reserve(USD(100)))
      .toThrow(DomainInvariantException);
  });
});

// ─── releaseReservation ───────────────────────────────────────────────────────

describe('WalletBalance#releaseReservation', () => {
  it('should move amount from reserved to available', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(10_000));
    const after  = before.releaseReservation(KRW(10_000));
    expect(after.available.amount).toBe(50_000);
    expect(after.reserved.amount).toBe(0);
  });

  it('total should be unchanged after release', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(10_000));
    const after  = before.releaseReservation(KRW(10_000));
    expect(after.total.amount).toBe(before.total.amount);
  });

  it('should throw when release amount exceeds reserved', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(5_000));
    expect(() => before.releaseReservation(KRW(10_000))).toThrow(DomainInvariantException);
  });

  it('should throw on currency mismatch', () => {
    expect(() => WalletBalance.of(KRW(0), KRW(5_000)).releaseReservation(USD(100)))
      .toThrow(DomainInvariantException);
  });
});

// ─── settleReservation ────────────────────────────────────────────────────────

describe('WalletBalance#settleReservation', () => {
  it('should decrease reserved without changing available', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(10_000));
    const after  = before.settleReservation(KRW(10_000));
    expect(after.available.amount).toBe(40_000);
    expect(after.reserved.amount).toBe(0);
  });

  it('total should decrease by the settled amount', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(10_000));
    const after  = before.settleReservation(KRW(10_000));
    expect(after.total.amount).toBe(before.total.amount - 10_000);
  });

  it('should allow partial settlement', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(10_000));
    const after  = before.settleReservation(KRW(4_000));
    expect(after.reserved.amount).toBe(6_000);
    expect(after.available.amount).toBe(40_000);
  });

  it('should throw when settlement amount exceeds reserved', () => {
    const before = WalletBalance.of(KRW(40_000), KRW(5_000));
    expect(() => before.settleReservation(KRW(10_000))).toThrow(DomainInvariantException);
  });

  it('should throw on currency mismatch', () => {
    expect(() => WalletBalance.of(KRW(0), KRW(5_000)).settleReservation(USD(100)))
      .toThrow(DomainInvariantException);
  });
});

// ─── Immutability ─────────────────────────────────────────────────────────────

describe('WalletBalance immutability', () => {
  it('credit should return a new instance', () => {
    const before = WalletBalance.zero('KRW');
    const after  = before.credit(KRW(1_000));
    expect(after).not.toBe(before);
    expect(before.available.isZero).toBe(true);
  });

  it('debit should return a new instance', () => {
    const before = WalletBalance.of(KRW(5_000), KRW(0));
    const after  = before.debit(KRW(1_000));
    expect(after).not.toBe(before);
    expect(before.available.amount).toBe(5_000);
  });

  it('reserve should return a new instance', () => {
    const before = WalletBalance.of(KRW(5_000), KRW(0));
    const after  = before.reserve(KRW(1_000));
    expect(after).not.toBe(before);
    expect(before.available.amount).toBe(5_000);
    expect(before.reserved.isZero).toBe(true);
  });
});
