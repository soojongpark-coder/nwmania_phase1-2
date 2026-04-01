import { AttributeValueType } from '../../domain/enums/AttributeValueType.enum';

// ─── Type-specific constraints ──────────────────────────────────────────────

/**
 * Constraints for STRING attributes.
 *
 * `allowedValues` restricts the attribute to a closed set of options
 * (e.g. server names, class names). When omitted, any non-empty string
 * that passes ProductAttribute's own validation (max 500 chars) is accepted.
 */
export interface StringConstraints {
  /** If provided, the value must be one of these exact strings. */
  readonly allowedValues?: readonly string[];
}

/**
 * Constraints for NUMBER attributes.
 *
 * Supports inclusive min/max range checks. Either, both, or neither may
 * be specified.
 */
export interface NumberConstraints {
  /** Inclusive minimum. */
  readonly min?: number;
  /** Inclusive maximum. */
  readonly max?: number;
}

/**
 * Constraints for STRING_LIST attributes.
 *
 * `allowedValues` restricts every element in the list to a closed set.
 */
export interface StringListConstraints {
  /** If provided, every element must be one of these exact strings. */
  readonly allowedValues?: readonly string[];
}

// ─── AttributeDefinition ────────────────────────────────────────────────────

/**
 * Defines the expected shape of a single product attribute within a schema.
 *
 * Used by GameAttributeSchema to validate a listing's attribute collection
 * against game-specific rules.
 *
 * @example
 * // A required numeric attribute with range:
 * { key: 'level', type: AttributeValueType.NUMBER, required: true, constraints: { min: 1, max: 999 } }
 *
 * // An optional string attribute with allowed values:
 * { key: 'server_name', type: AttributeValueType.STRING, required: false, constraints: { allowedValues: ['Bera', 'Scania'] } }
 */
export interface AttributeDefinition {
  /** The attribute key (must be valid ProductAttributeKey format). */
  readonly key: string;

  /** The expected value type. */
  readonly type: AttributeValueType;

  /** Whether this attribute must be present on the listing. */
  readonly required: boolean;

  /** Human-readable description for documentation / admin UI. */
  readonly description?: string;

  /**
   * Type-specific validation constraints.
   *
   * The caller is responsible for providing the correct constraint shape
   * for the declared type:
   *   - STRING      → StringConstraints
   *   - NUMBER      → NumberConstraints
   *   - STRING_LIST → StringListConstraints
   *   - BOOLEAN     → (no additional constraints)
   */
  readonly constraints?: StringConstraints | NumberConstraints | StringListConstraints;
}
