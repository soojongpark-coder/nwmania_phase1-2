import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface WalletIdProps {
  value: string;
}

/**
 * WalletId — strongly typed identity for the WalletAccount aggregate.
 *
 * Using a dedicated value object prevents ID mix-ups at compile time
 * (e.g. passing a TradeId where a WalletId is expected).
 *
 * Format: UUID v4  (e.g. "550e8400-e29b-41d4-a716-446655440000")
 *
 * @example
 * const id = WalletId.generate();            // new wallet
 * const id = WalletId.from('550e8400-...');  // from DB row
 * const raw: string = wallet.id.value;        // for persistence / events
 */
export class WalletId extends ValueObject<WalletIdProps> {
  /**
   * Reconstruct a WalletId from a persisted string.
   * @throws DomainInvariantException if the value is not a valid UUID.
   */
  static from(value: string): WalletId {
    if (!value || !isUuid(value)) {
      throw new DomainInvariantException(
        'WalletId',
        `"${value}" is not a valid UUID`,
      );
    }
    return new WalletId({ value });
  }

  /** Create a brand-new random WalletId. Use when opening a new wallet. */
  static generate(): WalletId {
    return new WalletId({ value: uuidv4() });
  }

  get value(): string {
    return this.props.value;
  }

  toString(): string {
    return this.props.value;
  }
}
