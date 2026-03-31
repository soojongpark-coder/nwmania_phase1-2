import { v4 as uuidv4, validate as isUuid } from 'uuid';
import { ValueObject } from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface PaymentIdProps {
  value: string;
}

/**
 * PaymentId — strongly typed identity for the PaymentRequest aggregate.
 *
 * Using a named value object instead of a raw `string` gives:
 *   - Compile-time prevention of ID mix-ups (e.g. passing a TradeId where a
 *     PaymentId is expected)
 *   - A single, validated entry point for ID creation
 *   - Structural equality via ValueObject.equals()
 *
 * Format: UUID v4  (e.g. "550e8400-e29b-41d4-a716-446655440000")
 *
 * @example
 * // Generate a new ID when creating a new PaymentRequest:
 * const id = PaymentId.generate();
 *
 * // Reconstruct from a persisted string (DB row, event payload):
 * const id = PaymentId.from('550e8400-e29b-41d4-a716-446655440000');
 *
 * // Use in domain comparisons:
 * if (payment.id.equals(other.id)) { ... }
 *
 * // Get the raw string for persistence or event payloads:
 * const raw: string = payment.id.value;
 */
export class PaymentId extends ValueObject<PaymentIdProps> {
  /**
   * Reconstruct a PaymentId from an existing string (DB row, event payload, etc.).
   * Validates UUID format — throws DomainInvariantException on invalid input.
   */
  static from(value: string): PaymentId {
    if (!value || !isUuid(value)) {
      throw new DomainInvariantException(
        'PaymentId',
        `"${value}" is not a valid UUID`,
      );
    }
    return new PaymentId({ value });
  }

  /** Create a brand-new random PaymentId. Use when creating a new PaymentRequest. */
  static generate(): PaymentId {
    return new PaymentId({ value: uuidv4() });
  }

  get value(): string {
    return this.props.value;
  }

  /** Allows `String(paymentId)` and template literals. */
  toString(): string {
    return this.props.value;
  }
}
