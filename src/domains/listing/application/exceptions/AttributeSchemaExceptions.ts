import { ApplicationException } from '../../../../shared/domain/exceptions/ApplicationException';
import { AttributeValidationError } from '../services/IAttributeSchema';

/**
 * Thrown when a listing's attribute collection does not conform to the
 * game-specific attribute schema.
 *
 * Carries the full list of validation errors so the caller (and ultimately
 * the API consumer) can see every problem at once rather than fixing them
 * one by one.
 *
 * Maps to HTTP 400 via the shared error handler.
 */
export class AttributeSchemaValidationException extends ApplicationException {
  readonly code = 'ATTRIBUTE_SCHEMA_VALIDATION';
  readonly httpStatus = 400;

  /** Structured list of per-attribute validation failures. */
  readonly errors: readonly AttributeValidationError[];

  /**
   * Field-level error details in the same shape as ValidationException.details,
   * so the HTTP error handler can render them identically.
   */
  readonly details: Record<string, string[]>;

  constructor(gameCode: string, errors: readonly AttributeValidationError[]) {
    super(
      `Attribute validation failed for game "${gameCode}" — ${errors.length} error(s).`,
    );
    this.errors = errors;

    // Build field-level details: key → [messages]
    const details: Record<string, string[]> = {};
    for (const err of errors) {
      if (!details[err.key]) details[err.key] = [];
      details[err.key].push(err.message);
    }
    this.details = details;
  }
}
