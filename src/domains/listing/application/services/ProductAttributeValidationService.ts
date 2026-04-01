import { Listing }                     from '../../domain/entities/Listing.entity';
import { ProductAttributeCollection }  from '../../domain/models/ProductAttributeCollection';
import { AttributeSchemaRegistry }     from './AttributeSchemaRegistry';
import { AttributeValidationResult }   from './AttributeValidationResult';
import { AttributeSchemaValidationException } from '../exceptions/AttributeSchemaExceptions';

/**
 * ProductAttributeValidationService — application-layer service that
 * validates a listing's attributes against the game-specific schema.
 *
 * Sits between use cases and the schema layer. Use cases call this
 * service before persisting attribute changes; the service resolves
 * the correct schema from the registry and runs validation.
 *
 * ─── Design notes ─────────────────────────────────────────────────────────────
 *
 *   - The Listing entity is unaware of schemas. Validation is an
 *     application-layer concern.
 *   - When no schema is registered for a game, the service returns a
 *     valid result with `schemaApplied = false`. The caller decides
 *     whether to allow or reject unschema'd games.
 *   - No Trade integration — this is purely a Listing + schema concern.
 *
 * @example
 * const service = new ProductAttributeValidationService(schemaRegistry);
 *
 * // Validate a full listing:
 * const result = service.validateListing(listing);
 *
 * // Validate raw gameCode + collection (e.g. before the listing is created):
 * const result = service.validate('lineage_m', attributeCollection);
 *
 * if (!result.isValid) {
 *   return Result.fail(
 *     new AttributeSchemaValidationException(result.gameCode, result.errors),
 *   );
 * }
 */
export class ProductAttributeValidationService {
  private readonly _registry: AttributeSchemaRegistry;

  constructor(registry: AttributeSchemaRegistry) {
    this._registry = registry;
  }

  /**
   * Validate a listing's attributes against the schema for its game code.
   *
   * Convenience method that extracts gameCode and attributes from the
   * listing aggregate.
   */
  validateListing(listing: Listing): AttributeValidationResult {
    return this.validate(listing.gameCode, listing.attributes);
  }

  /**
   * Validate an attribute collection against the schema for the given game code.
   *
   * Use this when validating attributes before a listing is created
   * (e.g. in a create request handler).
   */
  validate(gameCode: string, attributes: ProductAttributeCollection): AttributeValidationResult {
    const schema = this._registry.get(gameCode);

    // No schema registered for this game — pass with schemaApplied = false.
    if (!schema) {
      return AttributeValidationResult.valid(gameCode, false);
    }

    const result = schema.validate(attributes);

    if (result.isSuccess) {
      return AttributeValidationResult.valid(gameCode, true);
    }

    // Extract errors from the exception.
    const ex = result.error as AttributeSchemaValidationException;
    return AttributeValidationResult.invalid(gameCode, ex.errors);
  }
}
