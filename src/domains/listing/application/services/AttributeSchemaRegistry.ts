import { IAttributeSchema } from './IAttributeSchema';

/**
 * AttributeSchemaRegistry — a simple in-memory lookup from gameCode to
 * IAttributeSchema.
 *
 * Populated at application startup (e.g. in AppContainer) with one schema
 * per supported game. Use cases call `get(gameCode)` before persisting a
 * listing to validate its attributes.
 *
 * Returns `undefined` for unknown games so the caller can decide policy
 * (reject the listing, or allow it without schema validation).
 *
 * @example
 * const registry = new AttributeSchemaRegistry([lineageMSchema, mapleSchema]);
 * const schema = registry.get('lineage_m');
 * if (schema) {
 *   const result = schema.validate(listing.attributes);
 *   if (result.isFailure) return result;
 * }
 */
export class AttributeSchemaRegistry {
  private readonly _schemas: ReadonlyMap<string, IAttributeSchema>;

  constructor(schemas: readonly IAttributeSchema[] = []) {
    const map = new Map<string, IAttributeSchema>();
    for (const schema of schemas) {
      map.set(schema.gameCode, schema);
    }
    this._schemas = map;
  }

  /** Look up the schema for a game code. Returns undefined if not registered. */
  get(gameCode: string): IAttributeSchema | undefined {
    return this._schemas.get(gameCode);
  }

  /** Check whether a schema is registered for the given game code. */
  has(gameCode: string): boolean {
    return this._schemas.has(gameCode);
  }

  /** Number of registered schemas. */
  get size(): number {
    return this._schemas.size;
  }

  /** All registered game codes. */
  get gameCodes(): readonly string[] {
    return [...this._schemas.keys()];
  }
}
