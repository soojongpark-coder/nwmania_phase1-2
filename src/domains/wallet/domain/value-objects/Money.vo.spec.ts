/**
 * Money value object — unit tests.
 *
 * Covers:
 *   1. Construction — valid and invalid inputs.
 *   2. Arithmetic   — add, subtract (success and failure cases).
 *   3. Comparisons  — isGreaterThan, isGreaterThanOrEqualTo, isLessThan, isZero.
 *   4. Currency safety — cross-currency operations must throw.
 *   5. Immutability — operations return new instances.
 */
import { Money } from './Money.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Construction ─────────────────────────────────────────────────────────────

describe('Money.of — construction', () => {
  it('should create a valid Money instance', () => {
    const m = Money.of(10_000, 'KRW');
    expect(m.amount).toBe(10_000);
    expect(m.currency).toBe('KRW');
  });

  it('should upper-case the currency code', () => {
    expect(Money.of(100, 'usd').currency).toBe('USD');
    expect(Money.of(100, 'eur').currency).toBe('EUR');
  });

  it('should trim whitespace from currency code', () => {
    expect(Money.of(100, ' KRW ').currency).toBe('KRW');
  });

  it('should allow zero amount', () => {
    expect(() => Money.of(0, 'KRW')).not.toThrow();
    expect(Money.of(0, 'KRW').amount).toBe(0);
  });

  it('should throw on negative amount', () => {
    expect(() => Money.of(-1, 'KRW')).toThrow(DomainInvariantException);
  });

  it('should throw on non-integer amount', () => {
    expect(() => Money.of(1.5, 'KRW')).toThrow(DomainInvariantException);
    expect(() => Money.of(0.01, 'USD')).toThrow(DomainInvariantException);
  });

  it('should throw on empty currency string', () => {
    expect(() => Money.of(100, '')).toThrow(DomainInvariantException);
    expect(() => Money.of(100, '   ')).toThrow(DomainInvariantException);
  });
});

describe('Money.zero', () => {
  it('should create a zero Money', () => {
    const m = Money.zero('KRW');
    expect(m.amount).toBe(0);
    expect(m.currency).toBe('KRW');
    expect(m.isZero).toBe(true);
  });
});

// ─── Arithmetic ───────────────────────────────────────────────────────────────

describe('Money#add', () => {
  it('should add two Money values of the same currency', () => {
    const result = Money.of(3_000, 'KRW').add(Money.of(2_000, 'KRW'));
    expect(result.amount).toBe(5_000);
    expect(result.currency).toBe('KRW');
  });

  it('should produce zero when both are zero', () => {
    const result = Money.zero('KRW').add(Money.zero('KRW'));
    expect(result.isZero).toBe(true);
  });

  it('should throw on currency mismatch', () => {
    expect(() => Money.of(100, 'KRW').add(Money.of(100, 'USD')))
      .toThrow(DomainInvariantException);
  });
});

describe('Money#subtract', () => {
  it('should subtract a smaller amount', () => {
    const result = Money.of(5_000, 'KRW').subtract(Money.of(2_000, 'KRW'));
    expect(result.amount).toBe(3_000);
  });

  it('should allow subtracting the exact same amount (result = zero)', () => {
    const result = Money.of(5_000, 'KRW').subtract(Money.of(5_000, 'KRW'));
    expect(result.isZero).toBe(true);
  });

  it('should throw when the result would be negative', () => {
    expect(() => Money.of(1_000, 'KRW').subtract(Money.of(2_000, 'KRW')))
      .toThrow(DomainInvariantException);
  });

  it('should throw on currency mismatch', () => {
    expect(() => Money.of(5_000, 'KRW').subtract(Money.of(1_000, 'USD')))
      .toThrow(DomainInvariantException);
  });
});

// ─── Comparisons ──────────────────────────────────────────────────────────────

describe('Money comparisons', () => {
  const small  = Money.of(1_000, 'KRW');
  const medium = Money.of(5_000, 'KRW');
  const large  = Money.of(10_000, 'KRW');

  it('isGreaterThan — returns true when larger', () => {
    expect(large.isGreaterThan(medium)).toBe(true);
  });

  it('isGreaterThan — returns false when smaller', () => {
    expect(small.isGreaterThan(medium)).toBe(false);
  });

  it('isGreaterThan — returns false when equal', () => {
    expect(medium.isGreaterThan(Money.of(5_000, 'KRW'))).toBe(false);
  });

  it('isGreaterThanOrEqualTo — returns true when equal', () => {
    expect(medium.isGreaterThanOrEqualTo(Money.of(5_000, 'KRW'))).toBe(true);
  });

  it('isGreaterThanOrEqualTo — returns true when larger', () => {
    expect(large.isGreaterThanOrEqualTo(small)).toBe(true);
  });

  it('isGreaterThanOrEqualTo — returns false when smaller', () => {
    expect(small.isGreaterThanOrEqualTo(medium)).toBe(false);
  });

  it('isLessThan — returns true when smaller', () => {
    expect(small.isLessThan(medium)).toBe(true);
  });

  it('isLessThan — returns false when larger', () => {
    expect(large.isLessThan(medium)).toBe(false);
  });

  it('isLessThan — returns false when equal', () => {
    expect(medium.isLessThan(Money.of(5_000, 'KRW'))).toBe(false);
  });

  it('isZero — true only for zero amount', () => {
    expect(Money.zero('KRW').isZero).toBe(true);
    expect(Money.of(1, 'KRW').isZero).toBe(false);
  });

  it('comparisons throw on currency mismatch', () => {
    expect(() => small.isGreaterThan(Money.of(100, 'USD'))).toThrow(DomainInvariantException);
    expect(() => small.isLessThan(Money.of(100, 'USD'))).toThrow(DomainInvariantException);
    expect(() => small.isGreaterThanOrEqualTo(Money.of(100, 'USD'))).toThrow(DomainInvariantException);
  });
});

// ─── Immutability ─────────────────────────────────────────────────────────────

describe('Money immutability', () => {
  it('add should not mutate the receiver', () => {
    const original = Money.of(5_000, 'KRW');
    original.add(Money.of(1_000, 'KRW'));
    expect(original.amount).toBe(5_000);
  });

  it('subtract should not mutate the receiver', () => {
    const original = Money.of(5_000, 'KRW');
    original.subtract(Money.of(1_000, 'KRW'));
    expect(original.amount).toBe(5_000);
  });

  it('add should return a different instance', () => {
    const a = Money.of(5_000, 'KRW');
    const b = a.add(Money.of(1_000, 'KRW'));
    expect(b).not.toBe(a);
  });
});

// ─── Equality (ValueObject structural equality) ───────────────────────────────

describe('Money equality', () => {
  it('equal amounts and currencies should be equal', () => {
    expect(Money.of(5_000, 'KRW').equals(Money.of(5_000, 'KRW'))).toBe(true);
  });

  it('different amounts should not be equal', () => {
    expect(Money.of(5_000, 'KRW').equals(Money.of(4_000, 'KRW'))).toBe(false);
  });

  it('different currencies should not be equal', () => {
    expect(Money.of(100, 'KRW').equals(Money.of(100, 'USD'))).toBe(false);
  });
});

// ─── toString ─────────────────────────────────────────────────────────────────

describe('Money#toString', () => {
  it('should format as "amount CURRENCY"', () => {
    expect(Money.of(10_000, 'KRW').toString()).toBe('10000 KRW');
    expect(Money.zero('USD').toString()).toBe('0 USD');
  });
});
