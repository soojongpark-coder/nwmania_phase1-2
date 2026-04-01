import { ProductAttributeValidationService } from './ProductAttributeValidationService';
import { AttributeSchemaRegistry }           from './AttributeSchemaRegistry';
import { GameAttributeSchema }               from './GameAttributeSchema';
import { AttributeValueType }                from '../../domain/enums/AttributeValueType.enum';
import { ProductAttribute }                  from '../../domain/value-objects/ProductAttribute.vo';
import { ProductAttributeCollection }        from '../../domain/models/ProductAttributeCollection';
import { Listing, CreateListingProps }        from '../../domain/entities/Listing.entity';
import { ProductType }                       from '../../domain/enums/ProductType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORRELATION = 'test-corr-id';

function col(...attrs: ProductAttribute[]): ProductAttributeCollection {
  return ProductAttributeCollection.from(attrs);
}

function makeListingProps(overrides: Partial<CreateListingProps> = {}): CreateListingProps {
  return {
    sellerId:      'usr_seller',
    gameCode:      'lineage_m',
    productType:   ProductType.GAME_ACCOUNT,
    title:         'Lineage M Account Lv80',
    price:         500_000,
    currency:      'KRW',
    quantity:      1,
    correlationId: CORRELATION,
    ...overrides,
  };
}

function makeActiveListing(overrides: Partial<CreateListingProps> = {}): Listing {
  const listing = Listing.create(makeListingProps(overrides));
  listing.pullDomainEvents();
  listing.publish(CORRELATION);
  listing.pullDomainEvents();
  return listing;
}

const lineageSchema = new GameAttributeSchema({
  gameCode: 'lineage_m',
  definitions: [
    { key: 'level',       type: AttributeValueType.NUMBER, required: true,  constraints: { min: 1, max: 999 } },
    { key: 'server_name', type: AttributeValueType.STRING, required: true,  constraints: { allowedValues: ['Aden', 'Giran', 'Talking_island'] } },
    { key: 'job_class',   type: AttributeValueType.STRING, required: true },
    { key: 'has_pet',     type: AttributeValueType.BOOLEAN, required: false },
  ],
});

const mapleSchema = new GameAttributeSchema({
  gameCode: 'maplestory',
  definitions: [
    { key: 'level',       type: AttributeValueType.NUMBER, required: true,  constraints: { min: 1, max: 300 } },
    { key: 'server_name', type: AttributeValueType.STRING, required: true,  constraints: { allowedValues: ['Bera', 'Scania', 'Reboot'] } },
    { key: 'job_class',   type: AttributeValueType.STRING, required: true },
  ],
});

function makeService(): ProductAttributeValidationService {
  const registry = new AttributeSchemaRegistry([lineageSchema, mapleSchema]);
  return new ProductAttributeValidationService(registry);
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('ProductAttributeValidationService', () => {
  // ─── validate() — schema found, valid attributes ──────────────────────

  describe('validate() — valid attributes', () => {
    it('returns valid result when all required attributes are present and correct', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));

      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(true);
      expect(result.gameCode).toBe('lineage_m');
      expect(result.errorCount).toBe(0);
    });

    it('allows optional attributes to be absent', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
        // has_pet is optional — not provided
      ));
      expect(result.isValid).toBe(true);
    });

    it('allows optional attributes to be present', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
        ProductAttribute.boolean('has_pet', true),
      ));
      expect(result.isValid).toBe(true);
    });
  });

  // ─── validate() — schema found, missing required ──────────────────────

  describe('validate() — missing required attributes', () => {
    it('detects a single missing required attribute', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('job_class', 'Dark Elf'),
        // server_name missing
      ));

      expect(result.isValid).toBe(false);
      expect(result.errorCount).toBe(1);
      expect(result.errors[0].code).toBe('REQUIRED_MISSING');
      expect(result.errors[0].key).toBe('server_name');
    });

    it('detects multiple missing required attributes', () => {
      const service = makeService();
      const result = service.validate('lineage_m', ProductAttributeCollection.empty());

      expect(result.isValid).toBe(false);
      expect(result.errorCount).toBe(3); // level, server_name, job_class
      const keys = result.errors.map((e) => e.key).sort();
      expect(keys).toEqual(['job_class', 'level', 'server_name']);
    });
  });

  // ─── validate() — type mismatch ───────────────────────────────────────

  describe('validate() — type mismatch', () => {
    it('detects wrong attribute type', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.string('level', 'eighty'), // should be NUMBER
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));

      expect(result.isValid).toBe(false);
      const typeMismatch = result.errors.find((e) => e.code === 'TYPE_MISMATCH');
      expect(typeMismatch).toBeDefined();
      expect(typeMismatch!.key).toBe('level');
    });
  });

  // ─── validate() — constraint violations ───────────────────────────────

  describe('validate() — constraint violations', () => {
    it('detects number out of range', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 1000), // max 999
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('NUMBER_OUT_OF_RANGE');
    });

    it('detects disallowed string value', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'UnknownServer'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('VALUE_NOT_ALLOWED');
    });
  });

  // ─── validate() — unknown keys (strict mode) ─────────────────────────

  describe('validate() — unknown keys', () => {
    it('rejects unknown keys in strict mode', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
        ProductAttribute.string('garbage_key', 'whatever'),
      ));

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('UNKNOWN_KEY');
      expect(result.errors[0].key).toBe('garbage_key');
    });
  });

  // ─── validate() — multiple errors combined ────────────────────────────

  describe('validate() — combined errors', () => {
    it('collects all errors at once', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.string('level', 'wrong_type'),   // type mismatch
        // server_name missing (required)
        ProductAttribute.string('job_class', 'Dark Elf'),
        ProductAttribute.string('extra', 'x'),            // unknown key
      ));

      expect(result.isValid).toBe(false);
      expect(result.errorCount).toBeGreaterThanOrEqual(3);
      const codes = result.errors.map((e) => e.code);
      expect(codes).toContain('REQUIRED_MISSING');
      expect(codes).toContain('TYPE_MISMATCH');
      expect(codes).toContain('UNKNOWN_KEY');
    });
  });

  // ─── validate() — no schema registered ────────────────────────────────

  describe('validate() — no schema registered', () => {
    it('returns valid with schemaApplied = false for unknown game', () => {
      const service = makeService();
      const result = service.validate('unknown_game', col(
        ProductAttribute.string('anything', 'goes'),
      ));

      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(false);
      expect(result.gameCode).toBe('unknown_game');
    });

    it('returns valid for empty collection with unknown game', () => {
      const service = makeService();
      const result = service.validate('unknown_game', ProductAttributeCollection.empty());
      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(false);
    });
  });

  // ─── validateListing() — convenience method ───────────────────────────

  describe('validateListing()', () => {
    it('extracts gameCode and attributes from the listing', () => {
      const service = makeService();
      const listing = makeActiveListing({ gameCode: 'lineage_m' });
      listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
      listing.setAttribute(ProductAttribute.string('server_name', 'Aden'), CORRELATION);
      listing.setAttribute(ProductAttribute.string('job_class', 'Dark Elf'), CORRELATION);
      listing.pullDomainEvents();

      const result = service.validateListing(listing);
      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(true);
      expect(result.gameCode).toBe('lineage_m');
    });

    it('detects missing required attributes on a listing', () => {
      const service = makeService();
      const listing = makeActiveListing({ gameCode: 'lineage_m' });
      // No attributes set — all required keys are missing.

      const result = service.validateListing(listing);
      expect(result.isValid).toBe(false);
      expect(result.errorCount).toBe(3);
    });

    it('returns valid with schemaApplied = false for unknown game listing', () => {
      const service = makeService();
      const listing = makeActiveListing({ gameCode: 'no_schema_game' });

      const result = service.validateListing(listing);
      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(false);
    });
  });

  // ─── errorsByKey accessor ─────────────────────────────────────────────

  describe('errorsByKey', () => {
    it('groups errors by attribute key', () => {
      const service = makeService();
      const result = service.validate('lineage_m', ProductAttributeCollection.empty());

      expect(result.isValid).toBe(false);
      const byKey = result.errorsByKey;
      expect(byKey['level']).toBeDefined();
      expect(byKey['level']).toHaveLength(1);
      expect(byKey['server_name']).toBeDefined();
      expect(byKey['job_class']).toBeDefined();
    });

    it('returns empty object when valid', () => {
      const service = makeService();
      const result = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));
      expect(result.errorsByKey).toEqual({});
    });
  });

  // ─── Cross-game isolation ─────────────────────────────────────────────

  describe('cross-game isolation', () => {
    it('applies the correct schema per game code', () => {
      const service = makeService();

      // MapleStory max level is 300 — 275 is valid.
      const mapleResult = service.validate('maplestory', col(
        ProductAttribute.number('level', 275),
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.string('job_class', 'Adele'),
      ));
      expect(mapleResult.isValid).toBe(true);

      // Lineage M max level is 999 — 275 is also valid.
      const lineageResult = service.validate('lineage_m', col(
        ProductAttribute.number('level', 275),
        ProductAttribute.string('server_name', 'Aden'),
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));
      expect(lineageResult.isValid).toBe(true);
    });

    it('rejects server names across games correctly', () => {
      const service = makeService();

      // "Bera" is valid for MapleStory, not for Lineage M.
      const lineageResult = service.validate('lineage_m', col(
        ProductAttribute.number('level', 80),
        ProductAttribute.string('server_name', 'Bera'), // invalid for lineage
        ProductAttribute.string('job_class', 'Dark Elf'),
      ));
      expect(lineageResult.isValid).toBe(false);
      expect(lineageResult.errors[0].code).toBe('VALUE_NOT_ALLOWED');

      // Same server name is valid for MapleStory.
      const mapleResult = service.validate('maplestory', col(
        ProductAttribute.number('level', 200),
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.string('job_class', 'Adele'),
      ));
      expect(mapleResult.isValid).toBe(true);
    });
  });
});
