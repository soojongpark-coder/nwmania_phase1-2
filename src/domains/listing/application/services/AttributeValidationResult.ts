import { AttributeValidationError } from './IAttributeSchema';

/**
 * Structured result of attribute schema validation.
 *
 * Encapsulates the outcome of validating a listing's attribute collection
 * against a game-specific schema. Provides both a pass/fail flag and
 * the full list of errors for inspection.
 *
 * Use cases receive this from ProductAttributeValidationService and can:
 *   - Check `isValid` for a quick pass/fail decision.
 *   - Read `errors` for structured, machine-readable failure details.
 *   - Read `errorsByKey` for field-level error grouping (HTTP response format).
 *   - Check `schemaApplied` to know whether a schema existed for the game.
 *
 * @example
 * const result = validationService.validate(listing);
 * if (!result.isValid) {
 *   return Result.fail(new AttributeSchemaValidationException(gameCode, result.errors));
 * }
 */
export class AttributeValidationResult {
  /** The game code that was validated against. */
  readonly gameCode: string;

  /**
   * Whether a schema was found and applied for this game code.
   *
   * When false, the result is always valid — there were no rules to
   * violate. The caller may choose to treat "no schema" as an error
   * depending on business policy.
   */
  readonly schemaApplied: boolean;

  /** The list of validation errors. Empty when valid. */
  readonly errors: readonly AttributeValidationError[];

  private constructor(
    gameCode: string,
    schemaApplied: boolean,
    errors: readonly AttributeValidationError[],
  ) {
    this.gameCode      = gameCode;
    this.schemaApplied = schemaApplied;
    this.errors        = errors;
  }

  // ─── Static factories ────────────────────────────────────────────────

  /** Validation passed (or no schema was applied). */
  static valid(gameCode: string, schemaApplied: boolean): AttributeValidationResult {
    return new AttributeValidationResult(gameCode, schemaApplied, []);
  }

  /** Validation failed with the given errors. */
  static invalid(gameCode: string, errors: readonly AttributeValidationError[]): AttributeValidationResult {
    return new AttributeValidationResult(gameCode, true, errors);
  }

  // ─── Accessors ──────────────────────────────────────────────────────

  /** True when there are no validation errors. */
  get isValid(): boolean {
    return this.errors.length === 0;
  }

  /** Number of validation errors. */
  get errorCount(): number {
    return this.errors.length;
  }

  /**
   * Errors grouped by attribute key.
   *
   * Matches the `Record<string, string[]>` shape used by
   * ValidationException.details for consistent HTTP error responses.
   */
  get errorsByKey(): Record<string, string[]> {
    const grouped: Record<string, string[]> = {};
    for (const err of this.errors) {
      if (!grouped[err.key]) grouped[err.key] = [];
      grouped[err.key].push(err.message);
    }
    return grouped;
  }
}
