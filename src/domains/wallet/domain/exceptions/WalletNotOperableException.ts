import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { WalletStatus } from '../enums/WalletStatus.enum';

/**
 * Raised when a mutating operation is attempted on a WalletAccount that is
 * not in ACTIVE status.
 *
 * HTTP 422 Unprocessable Entity (inherited from DomainException).
 *
 * ─── When to throw ────────────────────────────────────────────────────────────
 *
 *   WalletAccount.credit()           — wallet is FROZEN or CLOSED
 *   WalletAccount.debit()            — wallet is FROZEN or CLOSED
 *   WalletAccount.reserve()          — wallet is FROZEN or CLOSED
 *   WalletAccount.releaseReservation() — wallet is CLOSED
 *   WalletAccount.settleReservation()  — wallet is CLOSED
 *   WalletAccount.freeze()           — wallet is already FROZEN or CLOSED
 *   WalletAccount.unfreeze()         — wallet is ACTIVE or CLOSED (not FROZEN)
 *   WalletAccount.close()            — wallet is already CLOSED
 *
 * @example
 * // Inside WalletAccount.debit():
 * if (this._status !== WalletStatus.ACTIVE) {
 *   throw new WalletNotOperableException(this._id.value, this._status, 'debit');
 * }
 *
 * // Produces message:
 * // 'Wallet "wlt_abc" cannot perform "debit": wallet status is FROZEN.'
 */
export class WalletNotOperableException extends DomainException {
  readonly code = 'WALLET_NOT_OPERABLE';

  constructor(walletId: string, status: WalletStatus, operation: string) {
    super(
      `Wallet "${walletId}" cannot perform "${operation}": ` +
        `wallet status is ${status}.`,
    );
  }
}
