import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject }            from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface AccountListingIdProps {
  readonly value: string;
}

/**
 * AccountListingId — strongly typed identity for the AccountListing aggregate.
 *
 * Prevents accidental mix-ups with ListingId, TradeId, or other domain IDs.
 *
 * Format: UUID v4
 */
export class AccountListingId extends ValueObject<AccountListingIdProps> {
  /**
   * Reconstruct from an existing string (DB row, event payload, etc.).
   * Validates UUID v4 format.
   */
  static from(value: string): AccountListingId {
    if (!value || !isUuid(value) || value[14] !== '4') {
      throw new DomainInvariantException(
        'AccountListingId',
        `"${value}" is not a valid UUID v4`,
      );
    }
    return new AccountListingId({ value });
  }

  /** Create a brand-new random AccountListingId. */
  static generate(): AccountListingId {
    return new AccountListingId({ value: uuidv4() });
  }

  get value(): string {
    return this.props.value;
  }

  toString(): string {
    return this.props.value;
  }
}
