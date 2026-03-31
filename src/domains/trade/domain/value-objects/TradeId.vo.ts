import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface TradeIdProps {
  value: string;
}

/**
 * TradeId — strongly typed identity for the Trade aggregate.
 *
 * Using a named value object instead of a raw `string` gives:
 *   - Compile-time prevention of ID mix-ups (e.g. passing a WalletId where a TradeId is expected)
 *   - A single validated entry point for ID creation
 *   - A clear `toString()` contract for persistence and logging
 *
 * Format: UUID v4  (e.g. "550e8400-e29b-41d4-a716-446655440000")
 *
 * @example
 * // Generate a new ID for a new trade:
 * const id = TradeId.generate();
 *
 * // Reconstruct from a persisted string (e.g. from a DB row):
 * const id = TradeId.from('550e8400-e29b-41d4-a716-446655440000');
 *
 * // Use in domain logic:
 * if (trade.id.equals(other.id)) { ... }
 *
 * // Get the raw string for persistence or event payloads:
 * const raw: string = trade.id.value;
 */
export class TradeId extends ValueObject<TradeIdProps> {
  /**
   * Reconstruct a TradeId from an existing string (DB row, event payload, etc.).
   * Validates UUID format — throws DomainInvariantException on invalid input.
   */
  static from(value: string): TradeId {
    if (!value || !isUuid(value)) {
      throw new DomainInvariantException(
        'TradeId',
        `"${value}" is not a valid UUID`,
      );
    }
    return new TradeId({ value });
  }

  /** Create a brand-new random TradeId. Use when creating a new Trade aggregate. */
  static generate(): TradeId {
    return new TradeId({ value: uuidv4() });
  }

  get value(): string {
    return this.props.value;
  }

  /** Convenience — allows `String(tradeId)` and template literals. */
  toString(): string {
    return this.props.value;
  }
}
