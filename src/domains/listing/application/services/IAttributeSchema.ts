import { Result }                       from '../../../../shared/domain/result/Result';
import { ProductAttributeCollection }   from '../../domain/models/ProductAttributeCollection';

// ─── Validation error detail ────────────────────────────────────────────────

/**
 * Describes a single attribute validation failure.
 *
 * Collected by the schema's validate() method and bundled into an
 * AttributeSchemaValidationException so the caller gets a complete
 * picture of all problems at once.
 */
export interface AttributeValidationError {
  /** The attribute key that failed validation (or the missing key). */
  readonly key: string;

  /**
   * Machine-readable error code.
   *
   *   REQUIRED_MISSING    — a required attribute is not present
   *   TYPE_MISMATCH       — attribute type does not match definition
   *   VALUE_NOT_ALLOWED   — value is not in the allowedValues set
   *   NUMBER_OUT_OF_RANGE — number value is outside min/max range
   *   UNKNOWN_KEY         — key is not defined in the schema (strict mode)
   */
  readonly code:
    | 'REQUIRED_MISSING'
    | 'TYPE_MISMATCH'
    | 'VALUE_NOT_ALLOWED'
    | 'NUMBER_OUT_OF_RANGE'
    | 'UNKNOWN_KEY';

  /** Human-readable explanation of the failure. */
  readonly message: string;
}

// ─── Schema interface ───────────────────────────────────────────────────────

/**
 * IAttributeSchema — contract for validating a listing's attributes
 * against a game-specific schema.
 *
 * Implementations define which attributes are required, which types
 * they must be, and what value constraints apply. The Listing entity
 * is completely unaware of schemas — validation happens at the
 * application layer before persistence.
 *
 * Follows the same injectable-service pattern as IOrderPolicy.
 */
export interface IAttributeSchema {
  /** The game code this schema applies to (e.g. "lineage_m", "maplestory"). */
  readonly gameCode: string;

  /**
   * Validate an attribute collection against this schema.
   *
   * Returns Result.void() on success, or Result.fail() with an
   * AttributeSchemaValidationException containing all errors.
   *
   * All checks run to completion — errors are never short-circuited
   * so the caller gets the full list of problems.
   */
  validate(attributes: ProductAttributeCollection): Result<void>;
}
