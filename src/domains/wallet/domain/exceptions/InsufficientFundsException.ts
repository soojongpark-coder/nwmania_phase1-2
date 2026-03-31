import { DomainException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * Raised when a debit or reserve operation is attempted on a WalletAccount
 * whose available balance is less than the requested amount.
 *
 * HTTP 422 Unprocessable Entity (inherited from DomainException).
 *
 * ─── When to throw ────────────────────────────────────────────────────────────
 *
 *   WalletAccount.debit()   — available < debitAmount
 *   WalletAccount.reserve() — available < reserveAmount
 *
 * ─── When NOT to throw ────────────────────────────────────────────────────────
 *
 *   Do not use this for a negative-balance check on the reserved side —
 *   that would indicate a data integrity bug, not an expected business condition.
 *   Use DomainInvariantException or a system alert instead.
 *
 * @example
 * // Inside WalletAccount.debit():
 * if (amount.isGreaterThan(this._balance.available)) {
 *   throw new InsufficientFundsException(
 *     this._id.value,
 *     amount,
 *     this._balance.available,
 *   );
 * }
 *
 * // Produces message:
 * // 'Wallet "wlt_abc": insufficient funds.
 * //  Required: 50000 KRW, available: 30000 KRW.'
 */
export class InsufficientFundsException extends DomainException {
  readonly code = 'INSUFFICIENT_FUNDS';

  constructor(
    walletId: string,
    required: { toString(): string },
    available: { toString(): string },
  ) {
    super(
      `Wallet "${walletId}": insufficient funds. ` +
        `Required: ${required.toString()}, available: ${available.toString()}.`,
    );
  }
}
