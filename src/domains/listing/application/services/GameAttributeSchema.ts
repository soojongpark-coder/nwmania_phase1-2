import { Result }                              from '../../../../shared/domain/result/Result';
import { ProductAttributeCollection }          from '../../domain/models/ProductAttributeCollection';
import { AttributeValueType }                  from '../../domain/enums/AttributeValueType.enum';
import { IAttributeSchema, AttributeValidationError } from './IAttributeSchema';
import {
  AttributeDefinition,
  StringConstraints,
  NumberConstraints,
  StringListConstraints,
}                                              from './AttributeDefinition';
import { AttributeSchemaValidationException }  from '../exceptions/AttributeSchemaExceptions';

// ─── Construction options ───────────────────────────────────────────────────

export interface GameAttributeSchemaOptions {
  /** The game code this schema applies to. */
  readonly gameCode: string;

  /** The attribute definitions for this game. */
  readonly definitions: readonly AttributeDefinition[];

  /**
   * When true (default), attributes whose keys are not in the schema
   * are rejected. Set to false to allow freeform attributes alongside
   * the defined ones.
   */
  readonly strict?: boolean;
}

// ─── Implementation ─────────────────────────────────────────────────────────

/**
 * GameAttributeSchema — validates a listing's attribute collection against
 * a set of game-specific attribute definitions.
 *
 * All checks run to completion so the caller gets the full list of errors.
 *
 * @example
 * const schema = new GameAttributeSchema({
 *   gameCode: 'lineage_m',
 *   definitions: [
 *     { key: 'level', type: AttributeValueType.NUMBER, required: true, constraints: { min: 1, max: 999 } },
 *     { key: 'server_name', type: AttributeValueType.STRING, required: true, constraints: { allowedValues: ['Aden', 'Giran'] } },
 *     { key: 'job_class', type: AttributeValueType.STRING, required: true },
 *   ],
 * });
 *
 * const result = schema.validate(listing.attributes);
 * if (result.isFailure) { ... }
 */
export class GameAttributeSchema implements IAttributeSchema {
  readonly gameCode: string;

  private readonly _definitions: ReadonlyMap<string, AttributeDefinition>;
  private readonly _strict: boolean;

  constructor(options: GameAttributeSchemaOptions) {
    this.gameCode     = options.gameCode;
    this._strict      = options.strict ?? true;

    const map = new Map<string, AttributeDefinition>();
    for (const def of options.definitions) {
      map.set(def.key, def);
    }
    this._definitions = map;
  }

  // ─── Accessors ──────────────────────────────────────────────────────────

  /** All attribute definitions in this schema. */
  get definitions(): readonly AttributeDefinition[] {
    return [...this._definitions.values()];
  }

  /** Whether unknown keys are rejected. */
  get strict(): boolean {
    return this._strict;
  }

  /** Get a definition by key, or undefined if not defined. */
  getDefinition(key: string): AttributeDefinition | undefined {
    return this._definitions.get(key);
  }

  /** All required keys in this schema. */
  get requiredKeys(): readonly string[] {
    return [...this._definitions.values()]
      .filter((d) => d.required)
      .map((d) => d.key);
  }

  // ─── Validation ─────────────────────────────────────────────────────────

  validate(attributes: ProductAttributeCollection): Result<void> {
    const errors: AttributeValidationError[] = [];

    // 1. Check required keys are present.
    for (const [key, def] of this._definitions) {
      if (def.required && !attributes.has(key)) {
        errors.push({
          key,
          code: 'REQUIRED_MISSING',
          message: `Required attribute "${key}" is missing.`,
        });
      }
    }

    // 2. Validate each attribute in the collection.
    for (const attr of attributes.getAll()) {
      const def = this._definitions.get(attr.key);

      // 2a. Unknown key check (strict mode).
      if (!def) {
        if (this._strict) {
          errors.push({
            key:     attr.key,
            code:    'UNKNOWN_KEY',
            message: `Attribute "${attr.key}" is not defined in the schema for game "${this.gameCode}".`,
          });
        }
        continue;
      }

      // 2b. Type mismatch — skip constraint checks if type is wrong.
      if (attr.type !== def.type) {
        errors.push({
          key:     attr.key,
          code:    'TYPE_MISMATCH',
          message: `Attribute "${attr.key}" expected type ${def.type}, got ${attr.type}.`,
        });
        continue;
      }

      // 2c. Type-specific constraint checks.
      if (def.constraints) {
        this._validateConstraints(attr.key, attr.type, attr.rawValue, def.constraints, errors);
      }
    }

    if (errors.length > 0) {
      return Result.fail(new AttributeSchemaValidationException(this.gameCode, errors));
    }

    return Result.void();
  }

  // ─── Private helpers ──────────────────────────────────────────────────

  private _validateConstraints(
    key:         string,
    type:        AttributeValueType,
    value:       string | number | boolean | readonly string[],
    constraints: StringConstraints | NumberConstraints | StringListConstraints,
    errors:      AttributeValidationError[],
  ): void {
    switch (type) {
      case AttributeValueType.STRING: {
        const c = constraints as StringConstraints;
        if (c.allowedValues && !c.allowedValues.includes(value as string)) {
          errors.push({
            key,
            code:    'VALUE_NOT_ALLOWED',
            message: `Attribute "${key}" value "${value}" is not allowed. Allowed: [${c.allowedValues.join(', ')}].`,
          });
        }
        break;
      }

      case AttributeValueType.NUMBER: {
        const c = constraints as NumberConstraints;
        const num = value as number;
        if (c.min !== undefined && num < c.min) {
          errors.push({
            key,
            code:    'NUMBER_OUT_OF_RANGE',
            message: `Attribute "${key}" value ${num} is below minimum ${c.min}.`,
          });
        }
        if (c.max !== undefined && num > c.max) {
          errors.push({
            key,
            code:    'NUMBER_OUT_OF_RANGE',
            message: `Attribute "${key}" value ${num} exceeds maximum ${c.max}.`,
          });
        }
        break;
      }

      case AttributeValueType.STRING_LIST: {
        const c = constraints as StringListConstraints;
        if (c.allowedValues) {
          for (const item of value as readonly string[]) {
            if (!c.allowedValues.includes(item)) {
              errors.push({
                key,
                code:    'VALUE_NOT_ALLOWED',
                message: `Attribute "${key}" element "${item}" is not allowed. Allowed: [${c.allowedValues.join(', ')}].`,
              });
            }
          }
        }
        break;
      }

      // BOOLEAN has no additional constraints.
      case AttributeValueType.BOOLEAN:
        break;
    }
  }
}
