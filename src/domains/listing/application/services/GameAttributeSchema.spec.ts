import { GameAttributeSchema }              from './GameAttributeSchema';
import { AttributeValueType }              from '../../domain/enums/AttributeValueType.enum';
import { ProductAttribute }                from '../../domain/value-objects/ProductAttribute.vo';
import { ProductAttributeCollection }      from '../../domain/models/ProductAttributeCollection';
import { AttributeSchemaValidationException } from '../exceptions/AttributeSchemaExceptions';
import { AttributeDefinition }             from './AttributeDefinition';

// ─── Helpers ────────────────────────────────────────────────────────────���───

function col(...attrs: ProductAttribute[]): ProductAttributeCollection {
  return ProductAttributeCollection.from(attrs);
}

function makeDef(overrides: Partial<AttributeDefinition> & { key: string; type: AttributeValueType }): AttributeDefinition {
  return { required: false, ...overrides };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('GameAttributeSchema', () => {
  // ─── Construction ───────────────────────────────────────────────────────

  describe('construction', () => {
    it('stores the gameCode', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'maplestory',
        definitions: [],
      });
      expect(schema.gameCode).toBe('maplestory');
    });

    it('defaults strict to true', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'maplestory',
        definitions: [],
      });
      expect(schema.strict).toBe(true);
    });

    it('accepts strict: false', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'maplestory',
        definitions: [],
        strict: false,
      });
      expect(schema.strict).toBe(false);
    });
  });

  // ─── Accessors ──────────────────────────────────────────────────────────

  describe('accessors', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'lineage_m',
      definitions: [
        makeDef({ key: 'level', type: AttributeValueType.NUMBER, required: true }),
        makeDef({ key: 'server', type: AttributeValueType.STRING, required: true }),
        makeDef({ key: 'has_pet', type: AttributeValueType.BOOLEAN, required: false }),
      ],
    });

    it('returns all definitions', () => {
      expect(schema.definitions).toHaveLength(3);
    });

    it('returns required keys only', () => {
      expect(schema.requiredKeys).toEqual(['level', 'server']);
    });

    it('retrieves a definition by key', () => {
      const def = schema.getDefinition('level');
      expect(def).toBeDefined();
      expect(def!.type).toBe(AttributeValueType.NUMBER);
    });

    it('returns undefined for unknown key', () => {
      expect(schema.getDefinition('unknown')).toBeUndefined();
    });
  });

  // ─── Required key validation ────────────────────────────────────────────

  describe('required keys', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'lineage_m',
      definitions: [
        makeDef({ key: 'level', type: AttributeValueType.NUMBER, required: true }),
        makeDef({ key: 'server', type: AttributeValueType.STRING, required: true }),
      ],
    });

    it('passes when all required keys are present', () => {
      const result = schema.validate(col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server', 'Aden'),
      ));
      expect(result.isSuccess).toBe(true);
    });

    it('fails when a required key is missing', () => {
      const result = schema.validate(col(
        ProductAttribute.number('level', 80),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors).toHaveLength(1);
      expect(ex.errors[0].code).toBe('REQUIRED_MISSING');
      expect(ex.errors[0].key).toBe('server');
    });

    it('reports all missing required keys at once', () => {
      const result = schema.validate(ProductAttributeCollection.empty());
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors).toHaveLength(2);
      expect(ex.errors.map((e) => e.key).sort()).toEqual(['level', 'server']);
    });
  });

  // ─── Type mismatch validation ───────────────────────────────────────────

  describe('type mismatch', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'bns',
      definitions: [
        makeDef({ key: 'level', type: AttributeValueType.NUMBER, required: false }),
      ],
    });

    it('fails when attribute type does not match definition', () => {
      const result = schema.validate(col(
        ProductAttribute.string('level', 'high'),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('TYPE_MISMATCH');
    });

    it('passes when type matches', () => {
      const result = schema.validate(col(
        ProductAttribute.number('level', 80),
      ));
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── String allowed values ──────────────────────────────────────────────

  describe('string allowed values', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'maplestory',
      definitions: [
        makeDef({
          key: 'server',
          type: AttributeValueType.STRING,
          required: false,
          constraints: { allowedValues: ['Bera', 'Scania', 'Reboot'] },
        }),
      ],
    });

    it('passes for an allowed value', () => {
      const result = schema.validate(col(ProductAttribute.string('server', 'Bera')));
      expect(result.isSuccess).toBe(true);
    });

    it('fails for a disallowed value', () => {
      const result = schema.validate(col(ProductAttribute.string('server', 'Windia')));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('VALUE_NOT_ALLOWED');
      expect(ex.errors[0].message).toContain('Windia');
    });
  });

  // ─── Number range constraints ───────────────────────────────────────────

  describe('number range constraints', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'lineage_m',
      definitions: [
        makeDef({
          key: 'level',
          type: AttributeValueType.NUMBER,
          required: false,
          constraints: { min: 1, max: 999 },
        }),
      ],
    });

    it('passes for a value within range', () => {
      const result = schema.validate(col(ProductAttribute.number('level', 80)));
      expect(result.isSuccess).toBe(true);
    });

    it('passes at exact min boundary', () => {
      const result = schema.validate(col(ProductAttribute.number('level', 1)));
      expect(result.isSuccess).toBe(true);
    });

    it('passes at exact max boundary', () => {
      const result = schema.validate(col(ProductAttribute.number('level', 999)));
      expect(result.isSuccess).toBe(true);
    });

    it('fails below min', () => {
      const result = schema.validate(col(ProductAttribute.number('level', 0)));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('NUMBER_OUT_OF_RANGE');
    });

    it('fails above max', () => {
      const result = schema.validate(col(ProductAttribute.number('level', 1000)));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('NUMBER_OUT_OF_RANGE');
    });

    it('works with min only', () => {
      const minOnly = new GameAttributeSchema({
        gameCode: 'test',
        definitions: [makeDef({ key: 'level', type: AttributeValueType.NUMBER, constraints: { min: 10 } })],
      });
      expect(minOnly.validate(col(ProductAttribute.number('level', 5))).isFailure).toBe(true);
      expect(minOnly.validate(col(ProductAttribute.number('level', 10))).isSuccess).toBe(true);
      expect(minOnly.validate(col(ProductAttribute.number('level', 99999))).isSuccess).toBe(true);
    });

    it('works with max only', () => {
      const maxOnly = new GameAttributeSchema({
        gameCode: 'test',
        definitions: [makeDef({ key: 'level', type: AttributeValueType.NUMBER, constraints: { max: 100 } })],
      });
      expect(maxOnly.validate(col(ProductAttribute.number('level', 101))).isFailure).toBe(true);
      expect(maxOnly.validate(col(ProductAttribute.number('level', 100))).isSuccess).toBe(true);
    });
  });

  // ─── String list allowed values ─────────────────────────────────────────

  describe('string list allowed values', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'maplestory',
      definitions: [
        makeDef({
          key: 'skills',
          type: AttributeValueType.STRING_LIST,
          required: false,
          constraints: { allowedValues: ['Heal', 'Buff', 'Teleport'] },
        }),
      ],
    });

    it('passes when all elements are allowed', () => {
      const result = schema.validate(col(
        ProductAttribute.stringList('skills', ['Heal', 'Buff']),
      ));
      expect(result.isSuccess).toBe(true);
    });

    it('fails when an element is not allowed', () => {
      const result = schema.validate(col(
        ProductAttribute.stringList('skills', ['Heal', 'Fireball']),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('VALUE_NOT_ALLOWED');
      expect(ex.errors[0].message).toContain('Fireball');
    });

    it('reports each disallowed element as a separate error', () => {
      const result = schema.validate(col(
        ProductAttribute.stringList('skills', ['Fireball', 'Meteor']),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors).toHaveLength(2);
    });
  });

  // ─── Strict mode (unknown keys) ────────────────────────────────────────

  describe('strict mode', () => {
    it('rejects unknown keys in strict mode (default)', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'bns',
        definitions: [
          makeDef({ key: 'level', type: AttributeValueType.NUMBER }),
        ],
      });
      const result = schema.validate(col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('unknown_key', 'surprise'),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('UNKNOWN_KEY');
    });

    it('allows unknown keys when strict is false', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'bns',
        definitions: [
          makeDef({ key: 'level', type: AttributeValueType.NUMBER }),
        ],
        strict: false,
      });
      const result = schema.validate(col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('freeform', 'any value'),
      ));
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Combined validation ────────────────────────────────────────────────

  describe('combined validation', () => {
    const schema = new GameAttributeSchema({
      gameCode: 'lineage_m',
      definitions: [
        makeDef({ key: 'level', type: AttributeValueType.NUMBER, required: true, constraints: { min: 1, max: 999 } }),
        makeDef({ key: 'server', type: AttributeValueType.STRING, required: true, constraints: { allowedValues: ['Aden', 'Giran'] } }),
        makeDef({ key: 'job_class', type: AttributeValueType.STRING, required: true }),
      ],
    });

    it('collects multiple errors across different checks', () => {
      // Missing level (required), wrong type for server, unknown key
      const result = schema.validate(col(
        ProductAttribute.number('server', 42),      // type mismatch (STRING expected)
        ProductAttribute.string('job_class', 'Warrior'),
        ProductAttribute.string('unknown', 'x'),    // unknown key in strict mode
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      const codes = ex.errors.map((e) => e.code);
      expect(codes).toContain('REQUIRED_MISSING');  // level
      expect(codes).toContain('TYPE_MISMATCH');     // server
      expect(codes).toContain('UNKNOWN_KEY');       // unknown
    });
  });

  // ─── Empty collection ───────────────────────────────────────────────────

  describe('empty collection', () => {
    it('passes when no attributes are required', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'simple',
        definitions: [
          makeDef({ key: 'optional_field', type: AttributeValueType.STRING }),
        ],
      });
      const result = schema.validate(ProductAttributeCollection.empty());
      expect(result.isSuccess).toBe(true);
    });

    it('fails when required attributes exist but collection is empty', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'strict',
        definitions: [
          makeDef({ key: 'level', type: AttributeValueType.NUMBER, required: true }),
        ],
      });
      const result = schema.validate(ProductAttributeCollection.empty());
      expect(result.isFailure).toBe(true);
    });
  });

  // ─── Boolean attributes ─────────────────────────────────────────────────

  describe('boolean attributes', () => {
    it('passes with no additional constraints', () => {
      const schema = new GameAttributeSchema({
        gameCode: 'test',
        definitions: [
          makeDef({ key: 'is_tradeable', type: AttributeValueType.BOOLEAN }),
        ],
      });
      const result = schema.validate(col(ProductAttribute.boolean('is_tradeable', false)));
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Real-world game schema example ─────────────────────────────────────

  describe('real-world: MapleStory account schema', () => {
    const mapleSchema = new GameAttributeSchema({
      gameCode: 'maplestory',
      definitions: [
        { key: 'server_name', type: AttributeValueType.STRING, required: true,
          constraints: { allowedValues: ['Bera', 'Scania', 'Reboot', 'Aurora'] } },
        { key: 'level', type: AttributeValueType.NUMBER, required: true,
          constraints: { min: 1, max: 300 } },
        { key: 'job_class', type: AttributeValueType.STRING, required: true },
        { key: 'has_arcane_symbols', type: AttributeValueType.BOOLEAN, required: false },
        { key: 'notable_items', type: AttributeValueType.STRING_LIST, required: false },
      ],
    });

    it('validates a fully valid MapleStory account listing', () => {
      const result = mapleSchema.validate(col(
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.number('level', 275),
        ProductAttribute.string('job_class', 'Adele'),
        ProductAttribute.boolean('has_arcane_symbols', true),
        ProductAttribute.stringList('notable_items', ['Genesis Weapon', 'Pitched Boss Set']),
      ));
      expect(result.isSuccess).toBe(true);
    });

    it('rejects a MapleStory listing with level out of range', () => {
      const result = mapleSchema.validate(col(
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.number('level', 301),
        ProductAttribute.string('job_class', 'Adele'),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].key).toBe('level');
      expect(ex.errors[0].code).toBe('NUMBER_OUT_OF_RANGE');
    });

    it('rejects a MapleStory listing with invalid server', () => {
      const result = mapleSchema.validate(col(
        ProductAttribute.string('server_name', 'Windia'),
        ProductAttribute.number('level', 200),
        ProductAttribute.string('job_class', 'Adele'),
      ));
      expect(result.isFailure).toBe(true);
      const ex = result.error as AttributeSchemaValidationException;
      expect(ex.errors[0].code).toBe('VALUE_NOT_ALLOWED');
    });
  });
});
