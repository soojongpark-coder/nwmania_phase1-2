import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject }            from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface ListingIdProps {
  readonly value: string;
}

/**
 * ListingId — strongly typed identity for the Listing aggregate.
 *
 * Using a named value object instead of a raw `string` gives:
 *   - Compile-time prevention of ID mix-ups (e.g. passing a TradeId where a
 *     ListingId is expected).
 *   - A single, validated entry point for construction — invalid UUIDs are
 *     rejected at the domain boundary, not silently persisted.
 *   - A clear `toString()` contract for persistence and logging.
 *
 * Format: UUID v4  (e.g. "550e8400-e29b-41d4-a716-446655440000")
 *
 * @example
 * // Generate a new ID for a new listing:
 * const id = ListingId.generate();
 *
 * // Reconstruct from a persisted string (DB row, event payload, etc.):
 * const id = ListingId.from('550e8400-e29b-41d4-a716-446655440000');
 *
 * // Structural equality:
 * if (listing.id.equals(other.id)) { ... }
 *
 * // Raw string for persistence / logging:
 * const raw: string = listing.id.value;
 */
export class ListingId extends ValueObject<ListingIdProps> {
  /**
   * Reconstruct a ListingId from an existing string (DB row, event payload, etc.).
   * Validates UUID format — throws DomainInvariantException on invalid input.
   */
  static from(value: string): ListingId {
    // isUuid() accepts any UUID version; the additional check on position 14
    // (the version nibble in a hyphenated UUID) enforces v4 specifically.
    // e.g. "550e8400-e29b-41d4-..."  position 14 === '4'  → v4 ✓
    //      "550e8400-e29b-11d4-..."  position 14 === '1'  → v1 ✗
    if (!value || !isUuid(value) || value[14] !== '4') {
      throw new DomainInvariantException(
        'ListingId',
        `"${value}" is not a valid UUID`,
      );
    }
    return new ListingId({ value });
  }

  /** Create a brand-new random ListingId. Use only when creating a new Listing. */
  static generate(): ListingId {
    return new ListingId({ value: uuidv4() });
  }

  get value(): string {
    return this.props.value;
  }

  /** Allows `String(listingId)` and template literals. */
  toString(): string {
    return this.props.value;
  }
}
