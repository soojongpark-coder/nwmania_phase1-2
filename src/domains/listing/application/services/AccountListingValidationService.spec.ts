import { AccountListingValidationService }   from './AccountListingValidationService';
import { ProductAttributeValidationService } from './ProductAttributeValidationService';
import { AttributeSchemaRegistry }           from './AttributeSchemaRegistry';
import { MAPLESTORY_ACCOUNT_SCHEMA }         from './schemas/MapleStoryAccountSchema';
import { AccountListing }                    from '../../domain/entities/AccountListing.entity';
import { AccountStatus }                     from '../../domain/enums/AccountStatus.enum';
import { ProductAttribute }                  from '../../domain/value-objects/ProductAttribute.vo';
import { ProductAttributeCollection }        from '../../domain/models/ProductAttributeCollection';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORRELATION = 'test-corr';
const LISTING_ID  = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

function col(...attrs: ProductAttribute[]): ProductAttributeCollection {
  return ProductAttributeCollection.from(attrs);
}

function validMapleAttrs(): ProductAttribute[] {
  return [
    ProductAttribute.string('server_name', 'Bera'),
    ProductAttribute.number('level', 275),
    ProductAttribute.string('job_class', 'Adele'),
  ];
}

function makeService(): AccountListingValidationService {
  const registry = new AttributeSchemaRegistry([MAPLESTORY_ACCOUNT_SCHEMA]);
  const attrValidator = new ProductAttributeValidationService(registry);
  return new AccountListingValidationService(attrValidator);
}

function makeAccountListing(
  gameCode = 'maplestory',
  attrs: ProductAttribute[] = validMapleAttrs(),
): AccountListing {
  const al = AccountListing.create({
    listingId: LISTING_ID,
    sellerId: 'usr_seller',
    gameCode,
    attributes: attrs,
    correlationId: CORRELATION,
  });
  al.pullDomainEvents();
  return al;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AccountListingValidationService', () => {
  // ─── Happy path ───────────────────────────────────────────────────────

  describe('valid account listing', () => {
    it('passes when all required attributes are present and valid', () => {
      const service = makeService();
      const al = makeAccountListing();
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(true);
      expect(result.schemaApplied).toBe(true);
      expect(result.gameCode).toBe('maplestory');
    });

    it('passes with optional attributes included', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ...validMapleAttrs(),
        ProductAttribute.number('equipment_score', 8500),
        ProductAttribute.number('collection_score', 12000),
        ProductAttribute.boolean('is_premium', true),
        ProductAttribute.stringList('notable_items', ['Genesis Weapon', 'Pitched Boss Set']),
      ]);
      const result = service.validateAccountListing(al);
      expect(result.isValid).toBe(true);
    });
  });

  // ─── Business rule: empty attributes ──────────────────────────────────

  describe('account attributes empty', () => {
    it('fails when account has no attributes', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', []);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      const codes = result.errors.map((e) => e.code);
      expect(codes).toContain('ACCOUNT_ATTRIBUTES_EMPTY');
    });
  });

  // ─── Business rule: unknown game ──────────────────────────────────────

  describe('unknown game schema', () => {
    it('fails when no schema is registered for the game', () => {
      const service = makeService();
      const al = makeAccountListing('unknown_game', [
        ProductAttribute.number('level', 80),
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      expect(result.schemaApplied).toBe(false);
      const codes = result.errors.map((e) => e.code);
      expect(codes).toContain('ACCOUNT_SCHEMA_NOT_FOUND');
    });
  });

  // ─── Business rule: non-editable status ───────────────────────────────

  describe('non-editable account status', () => {
    it('fails when account is FLAGGED', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
        AccountStatus.FLAGGED,
      );

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('ACCOUNT_STATUS_NOT_EDITABLE');
    });

    it('fails when account is REVOKED', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
        AccountStatus.REVOKED,
      );

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('ACCOUNT_STATUS_NOT_EDITABLE');
    });

    it('passes when account is PENDING_VERIFICATION', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
        AccountStatus.PENDING_VERIFICATION,
      );

      expect(result.isValid).toBe(true);
    });

    it('passes when account is VERIFIED', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
        AccountStatus.VERIFIED,
      );

      expect(result.isValid).toBe(true);
    });
  });

  // ─── Schema validation: missing required attributes ───────────────────

  describe('missing required attributes', () => {
    it('detects missing level', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.string('job_class', 'Adele'),
        // level missing
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      const missing = result.errors.find((e) => e.code === 'REQUIRED_MISSING');
      expect(missing).toBeDefined();
      expect(missing!.key).toBe('level');
    });

    it('detects multiple missing required attributes', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('job_class', 'Adele'),
        // server_name and level missing
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      const missingKeys = result.errors
        .filter((e) => e.code === 'REQUIRED_MISSING')
        .map((e) => e.key)
        .sort();
      expect(missingKeys).toEqual(['level', 'server_name']);
    });
  });

  // ─── Schema validation: type mismatch ─────────────────────────────────

  describe('type mismatch', () => {
    it('detects wrong attribute type', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.string('level', 'high'), // should be NUMBER
        ProductAttribute.string('job_class', 'Adele'),
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      const mismatch = result.errors.find((e) => e.code === 'TYPE_MISMATCH');
      expect(mismatch).toBeDefined();
      expect(mismatch!.key).toBe('level');
    });
  });

  // ─── Schema validation: value constraints ─────────────────────────────

  describe('value constraints', () => {
    it('rejects invalid server name', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Windia'), // not in allowed list
        ProductAttribute.number('level', 275),
        ProductAttribute.string('job_class', 'Adele'),
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('VALUE_NOT_ALLOWED');
    });

    it('rejects level out of range', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Bera'),
        ProductAttribute.number('level', 301), // max 300
        ProductAttribute.string('job_class', 'Adele'),
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('NUMBER_OUT_OF_RANGE');
    });

    it('rejects negative equipment score', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ...validMapleAttrs(),
        ProductAttribute.number('equipment_score', -1), // min 0
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
    });
  });

  // ─── Schema validation: unknown keys ──────────────────────────────────

  describe('unknown keys (strict mode)', () => {
    it('rejects attributes not in the schema', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ...validMapleAttrs(),
        ProductAttribute.string('garbage_field', 'xyz'),
      ]);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      expect(result.errors[0].code).toBe('UNKNOWN_KEY');
      expect(result.errors[0].key).toBe('garbage_field');
    });
  });

  // ─── Combined errors ──────────────────────────────────────────────────

  describe('combined errors', () => {
    it('collects business rule + schema errors together', () => {
      const service = makeService();
      // Empty attributes on a known game: both ACCOUNT_ATTRIBUTES_EMPTY
      // and REQUIRED_MISSING errors for all 3 required keys.
      const al = makeAccountListing('maplestory', []);
      const result = service.validateAccountListing(al);

      expect(result.isValid).toBe(false);
      const codes = result.errors.map((e) => e.code);
      expect(codes).toContain('ACCOUNT_ATTRIBUTES_EMPTY');
      expect(codes).toContain('REQUIRED_MISSING');
      expect(result.errorCount).toBeGreaterThanOrEqual(4); // 1 empty + 3 missing
    });
  });

  // ─── errorsByKey ──────────────────────────────────────────────────────

  describe('errorsByKey', () => {
    it('groups errors by attribute key', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', []);
      const result = service.validateAccountListing(al);

      const byKey = result.errorsByKey;
      expect(byKey['_attributes']).toBeDefined();
      expect(byKey['level']).toBeDefined();
      expect(byKey['server_name']).toBeDefined();
      expect(byKey['job_class']).toBeDefined();
    });

    it('returns empty object when valid', () => {
      const service = makeService();
      const al = makeAccountListing();
      const result = service.validateAccountListing(al);
      expect(result.errorsByKey).toEqual({});
    });
  });

  // ─── validate() with raw inputs ───────────────────────────────────────

  describe('validate() with raw inputs', () => {
    it('validates without an AccountListing aggregate', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
      );
      expect(result.isValid).toBe(true);
    });

    it('validates with accountStatus parameter', () => {
      const service = makeService();
      const result = service.validate(
        'maplestory',
        col(...validMapleAttrs()),
        AccountStatus.PENDING_VERIFICATION,
      );
      expect(result.isValid).toBe(true);
    });
  });

  // ─── MapleStory schema coverage ───────────────────────────────────────

  describe('MapleStory schema — full example', () => {
    it('accepts a fully loaded MapleStory account', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Reboot'),
        ProductAttribute.number('level', 260),
        ProductAttribute.string('job_class', 'Kanna'),
        ProductAttribute.number('equipment_score', 15000),
        ProductAttribute.number('collection_score', 8000),
        ProductAttribute.boolean('is_premium', false),
        ProductAttribute.stringList('notable_items', [
          'Arcane Umbra Weapon',
          'Genesis Badge',
        ]),
      ]);
      const result = service.validateAccountListing(al);
      expect(result.isValid).toBe(true);
    });

    it('accepts minimal required-only MapleStory account', () => {
      const service = makeService();
      const al = makeAccountListing('maplestory', [
        ProductAttribute.string('server_name', 'Elysium'),
        ProductAttribute.number('level', 1),
        ProductAttribute.string('job_class', 'Beginner'),
      ]);
      const result = service.validateAccountListing(al);
      expect(result.isValid).toBe(true);
    });
  });
});
