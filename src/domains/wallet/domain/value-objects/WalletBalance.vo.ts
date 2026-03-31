import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { Money } from './Money.vo';

interface WalletBalanceProps {
  available: Money;
  reserved: Money;
}

/**
 * WalletBalance — immutable snapshot of a wallet's funds breakdown.
 *
 * ─── Three numbers, one wallet ───────────────────────────────────────────────
 *
 *   available  — funds free to spend or reserve
 *   reserved   — funds held against active reservations (not spendable)
 *   total      — available + reserved (computed, not stored)
 *
 * ─── Operations ──────────────────────────────────────────────────────────────
 *
 *   credit()             available += amount
 *   debit()              available -= amount   (guards: available >= amount)
 *   reserve()            available -= amount,  reserved += amount
 *   releaseReservation() reserved  -= amount,  available += amount
 *   settleReservation()  reserved  -= amount   (funds leave the wallet)
 *
 *   All operations are pure — they return a NEW WalletBalance and never mutate
 *   the receiver. Currency must match on all operations.
 *
 * ─── Currency invariant ───────────────────────────────────────────────────────
 *
 *   A WalletBalance is single-currency. `available` and `reserved` must share
 *   the same currency code. Multi-currency wallets are modelled as separate
 *   WalletAccount aggregates.
 *
 * @example
 * let balance = WalletBalance.zero('KRW');
 * balance = balance.credit(Money.of(50_000, 'KRW'));   // available: 50_000
 * balance = balance.reserve(Money.of(10_000, 'KRW'));  // available: 40_000, reserved: 10_000
 * balance = balance.settleReservation(Money.of(10_000, 'KRW')); // reserved: 0, total: 40_000
 */
export class WalletBalance extends ValueObject<WalletBalanceProps> {
  /**
   * Create a WalletBalance with explicit available and reserved amounts.
   * @throws DomainInvariantException if currencies differ.
   */
  static of(available: Money, reserved: Money): WalletBalance {
    if (available.currency !== reserved.currency) {
      throw new DomainInvariantException(
        'WalletBalance',
        `available and reserved must share the same currency ` +
          `(got ${available.currency} and ${reserved.currency})`,
      );
    }
    return new WalletBalance({ available, reserved });
  }

  /** Convenience — creates a zero balance for the given currency. */
  static zero(currency: string): WalletBalance {
    return new WalletBalance({
      available: Money.zero(currency),
      reserved:  Money.zero(currency),
    });
  }

  // ─── Accessors ─────────────────────────────────────────────────────────────

  /** Funds free to spend or reserve. */
  get available(): Money {
    return this.props.available;
  }

  /** Funds held against active reservations. */
  get reserved(): Money {
    return this.props.reserved;
  }

  /** Total funds in the wallet: available + reserved. */
  get total(): Money {
    return this.props.available.add(this.props.reserved);
  }

  get currency(): string {
    return this.props.available.currency;
  }

  // ─── Balance mutation operations ───────────────────────────────────────────

  /**
   * Record an inbound credit: available increases.
   *
   * @throws DomainInvariantException on currency mismatch.
   */
  credit(amount: Money): WalletBalance {
    this.assertSameCurrency(amount);
    return new WalletBalance({
      available: this.props.available.add(amount),
      reserved:  this.props.reserved,
    });
  }

  /**
   * Record an outbound debit: available decreases.
   *
   * This method assumes the caller (WalletAccount) has already checked that
   * available >= amount and thrown InsufficientFundsException.
   * The DomainInvariantException here is a final safety-net, not the primary guard.
   *
   * @throws DomainInvariantException on currency mismatch or insufficient funds.
   */
  debit(amount: Money): WalletBalance {
    this.assertSameCurrency(amount);
    // subtract() throws DomainInvariantException if result < 0
    return new WalletBalance({
      available: this.props.available.subtract(amount),
      reserved:  this.props.reserved,
    });
  }

  /**
   * Create a reservation: move `amount` from available to reserved.
   *
   * @throws DomainInvariantException on currency mismatch or insufficient available funds.
   */
  reserve(amount: Money): WalletBalance {
    this.assertSameCurrency(amount);
    return new WalletBalance({
      available: this.props.available.subtract(amount),
      reserved:  this.props.reserved.add(amount),
    });
  }

  /**
   * Release a reservation: move `amount` back from reserved to available.
   *
   * @throws DomainInvariantException on currency mismatch or if reserved < amount
   *         (which would indicate a data integrity problem).
   */
  releaseReservation(amount: Money): WalletBalance {
    this.assertSameCurrency(amount);
    return new WalletBalance({
      available: this.props.available.add(amount),
      reserved:  this.props.reserved.subtract(amount),
    });
  }

  /**
   * Settle a reservation: `amount` leaves the wallet entirely.
   * Available balance is unchanged; reserved balance decreases.
   *
   * @throws DomainInvariantException on currency mismatch or if reserved < amount.
   */
  settleReservation(amount: Money): WalletBalance {
    this.assertSameCurrency(amount);
    return new WalletBalance({
      available: this.props.available,
      reserved:  this.props.reserved.subtract(amount),
    });
  }

  // ─── Private helpers ───────────────────────────────────────────────────────

  private assertSameCurrency(amount: Money): void {
    if (amount.currency !== this.props.available.currency) {
      throw new DomainInvariantException(
        'WalletBalance',
        `currency mismatch: wallet is ${this.props.available.currency}, ` +
          `operation amount is ${amount.currency}`,
      );
    }
  }
}
