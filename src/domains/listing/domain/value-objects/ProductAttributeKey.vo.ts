import { ValueObject }              from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

interface ProductAttributeKeyProps {
  readonly value: string;
}

/**
 * ProductAttributeKey — validated identifier for a product attribute.
 *
 * Keys are lowercase snake_case strings that uniquely identify an attribute
 * within a listing (e.g. "level", "server_name", "is_tradeable").
 *
 * Constraints:
 *   - Non-empty after trimming
 *   - Max 100 characters
 *   - Must match ^[a-z][a-z0-9_]*$ (lowercase, starts with letter)
 *
 * The snake_case constraint prevents "Level" vs "level" vs "LEVEL" drift
 * across sellers. Game-specific schema validation (Task 18-2) will further
 * restrict which keys are valid for which game.
 *
 * @example
 * const key = ProductAttributeKey.from('server_name');
 * const raw: string = key.value; // "server_name"
 */
export class ProductAttributeKey extends ValueObject<ProductAttributeKeyProps> {
  static readonly MAX_LENGTH = 100;
  private static readonly KEY_PATTERN = /^[a-z][a-z0-9_]*$/;

  /**
   * Construct a ProductAttributeKey from a raw string.
   * Trims whitespace before validation.
   * Throws DomainInvariantException on invalid input.
   */
  static from(value: string): ProductAttributeKey {
    const trimmed = value?.trim() ?? '';

    if (trimmed.length === 0) {
      throw new DomainInvariantException(
        'ProductAttributeKey',
        'Attribute key must not be empty.',
      );
    }

    if (trimmed.length > ProductAttributeKey.MAX_LENGTH) {
      throw new DomainInvariantException(
        'ProductAttributeKey',
        `Attribute key must not exceed ${ProductAttributeKey.MAX_LENGTH} characters — got ${trimmed.length}.`,
      );
    }

    if (!ProductAttributeKey.KEY_PATTERN.test(trimmed)) {
      throw new DomainInvariantException(
        'ProductAttributeKey',
        `Attribute key "${trimmed}" is invalid — must be lowercase snake_case starting with a letter (e.g. "level", "server_name").`,
      );
    }

    return new ProductAttributeKey({ value: trimmed });
  }

  get value(): string {
    return this.props.value;
  }

  /** Allows `String(key)` and template literals. */
  toString(): string {
    return this.props.value;
  }
}
