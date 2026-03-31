import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface MoneyProps {
  /** Amount in the smallest indivisible unit of the currency (e.g. won for KRW, cents for USD). */
  amount: number;
  /** ISO 4217 currency code (e.g. 'KRW', 'USD', 'EUR'). Always stored upper-cased. */
  currency: string;
}

/**
 * Money — immutable value object representing a monetary amount.
 *
 * ─── Design decisions ────────────────────────────────────────────────────────
 *
 *   1. Integer amounts only.
 *      All values are stored as integers in the smallest currency unit
 *      (e.g. cents for USD, whole KRW since KRW has no sub-unit).
 *      This eliminates floating-point rounding errors entirely.
 *
 *   2. Non-negative invariant.
 *      Money.of() rejects negative amounts — a negative balance is modelled
 *      as the *absence* of sufficient funds, never as a negative Money instance.
 *      subtract() throws DomainInvariantException if the result would be negative.
 *
 *   3. Currency-safe arithmetic.
 *      add() and subtract() throw DomainInvariantException on currency mismatch.
 *      Never silently mix currencies.
 *
 *   4. Immutable — every operation returns a new Money instance.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const price   = Money.of(10_000, 'KRW');  // ₩10,000
 * const fee     = Money.of(500,    'KRW');
 * const total   = price.add(fee);            // ₩10,500
 * const change  = total.subtract(fee);       // ₩10,000
 *
 * price.isGreaterThan(fee);                  // true
 * Money.zero('KRW').isZero();                // true
 */
export class Money extends ValueObject<MoneyProps> {
  /**
   * Create a Money value.
   *
   * @param amount   Non-negative integer in the smallest currency unit.
   * @param currency ISO 4217 currency code (case-insensitive; stored upper-cased).
   *
   * @throws DomainInvariantException if amount is negative or non-integer.
   * @throws DomainInvariantException if currency is empty.
   */
  static of(amount: number, currency: string): Money {
    if (!Number.isInteger(amount)) {
      throw new DomainInvariantException(
        'Money',
        `amount must be an integer, got ${amount}`,
      );
    }
    if (amount < 0) {
      throw new DomainInvariantException(
        'Money',
        `amount must be non-negative, got ${amount}`,
      );
    }
    if (!currency || currency.trim().length === 0) {
      throw new DomainInvariantException('Money', 'currency must not be empty');
    }
    return new Money({ amount, currency: currency.trim().toUpperCase() });
  }

  /** Convenience — creates a zero-amount Money for the given currency. */
  static zero(currency: string): Money {
    return Money.of(0, currency);
  }

  // ─── Accessors ─────────────────────────────────────────────────────────────

  /** The integer amount in the smallest currency unit. */
  get amount(): number {
    return this.props.amount;
  }

  /** ISO 4217 currency code, always upper-cased. */
  get currency(): string {
    return this.props.currency;
  }

  get isZero(): boolean {
    return this.props.amount === 0;
  }

  // ─── Arithmetic ────────────────────────────────────────────────────────────

  /**
   * Add another Money value.
   * @throws DomainInvariantException on currency mismatch.
   */
  add(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money({
      amount: this.props.amount + other.props.amount,
      currency: this.props.currency,
    });
  }

  /**
   * Subtract another Money value.
   * @throws DomainInvariantException on currency mismatch.
   * @throws DomainInvariantException if the result would be negative.
   */
  subtract(other: Money): Money {
    this.assertSameCurrency(other);
    const result = this.props.amount - other.props.amount;
    if (result < 0) {
      throw new DomainInvariantException(
        'Money',
        `subtraction would produce a negative amount ` +
          `(${this.props.amount} - ${other.props.amount} = ${result} ${this.props.currency})`,
      );
    }
    return new Money({ amount: result, currency: this.props.currency });
  }

  // ─── Comparisons ───────────────────────────────────────────────────────────

  /** @throws DomainInvariantException on currency mismatch. */
  isGreaterThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.props.amount > other.props.amount;
  }

  /** @throws DomainInvariantException on currency mismatch. */
  isGreaterThanOrEqualTo(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.props.amount >= other.props.amount;
  }

  /** @throws DomainInvariantException on currency mismatch. */
  isLessThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this.props.amount < other.props.amount;
  }

  // ─── Display ───────────────────────────────────────────────────────────────

  /** e.g. "10000 KRW" */
  toString(): string {
    return `${this.props.amount} ${this.props.currency}`;
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private assertSameCurrency(other: Money): void {
    if (this.props.currency !== other.props.currency) {
      throw new DomainInvariantException(
        'Money',
        `currency mismatch: cannot combine ${this.props.currency} and ${other.props.currency}`,
      );
    }
  }
}
