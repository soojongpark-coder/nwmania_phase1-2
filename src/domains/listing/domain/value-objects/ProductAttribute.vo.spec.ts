import { ProductAttribute }          from './ProductAttribute.vo';
import { AttributeValueType }       from '../enums/AttributeValueType.enum';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

describe('ProductAttribute', () => {
  // ─── string() ─────────────────────────────────────────────────────────────

  describe('string()', () => {
    it('creates a STRING attribute', () => {
      const attr = ProductAttribute.string('server_name', 'Bera');
      expect(attr.key).toBe('server_name');
      expect(attr.type).toBe(AttributeValueType.STRING);
      expect(attr.stringValue).toBe('Bera');
    });

    it('trims whitespace from the value', () => {
      const attr = ProductAttribute.string('class_name', '  Warrior  ');
      expect(attr.stringValue).toBe('Warrior');
    });

    it('throws on empty value', () => {
      expect(() => ProductAttribute.string('name', '')).toThrow(DomainInvariantException);
    });

    it('throws on whitespace-only value', () => {
      expect(() => ProductAttribute.string('name', '   ')).toThrow(DomainInvariantException);
    });

    it('throws when value exceeds 500 characters', () => {
      const long = 'x'.repeat(501);
      expect(() => ProductAttribute.string('desc', long)).toThrow(DomainInvariantException);
    });

    it('accepts a value at exactly 500 characters', () => {
      const max = 'x'.repeat(500);
      const attr = ProductAttribute.string('desc', max);
      expect(attr.stringValue).toBe(max);
    });
  });

  // ─── number() ─────────────────────────────────────────────────────────────

  describe('number()', () => {
    it('creates a NUMBER attribute with an integer', () => {
      const attr = ProductAttribute.number('level', 80);
      expect(attr.key).toBe('level');
      expect(attr.type).toBe(AttributeValueType.NUMBER);
      expect(attr.numberValue).toBe(80);
    });

    it('creates a NUMBER attribute with a float', () => {
      const attr = ProductAttribute.number('enhancement', 3.5);
      expect(attr.numberValue).toBe(3.5);
    });

    it('accepts zero', () => {
      const attr = ProductAttribute.number('deaths', 0);
      expect(attr.numberValue).toBe(0);
    });

    it('accepts negative numbers', () => {
      const attr = ProductAttribute.number('karma', -100);
      expect(attr.numberValue).toBe(-100);
    });

    it('throws on NaN', () => {
      expect(() => ProductAttribute.number('level', NaN)).toThrow(DomainInvariantException);
    });

    it('throws on Infinity', () => {
      expect(() => ProductAttribute.number('level', Infinity)).toThrow(DomainInvariantException);
    });

    it('throws on -Infinity', () => {
      expect(() => ProductAttribute.number('level', -Infinity)).toThrow(DomainInvariantException);
    });
  });

  // ─── boolean() ────────────────────────────────────────────────────────────

  describe('boolean()', () => {
    it('creates a BOOLEAN attribute with true', () => {
      const attr = ProductAttribute.boolean('is_tradeable', true);
      expect(attr.key).toBe('is_tradeable');
      expect(attr.type).toBe(AttributeValueType.BOOLEAN);
      expect(attr.booleanValue).toBe(true);
    });

    it('creates a BOOLEAN attribute with false', () => {
      const attr = ProductAttribute.boolean('has_pet', false);
      expect(attr.booleanValue).toBe(false);
    });

    it('throws on non-boolean value (number 0)', () => {
      expect(() => ProductAttribute.boolean('flag', 0 as unknown as boolean)).toThrow(
        DomainInvariantException,
      );
    });

    it('throws on non-boolean value (string "true")', () => {
      expect(() => ProductAttribute.boolean('flag', 'true' as unknown as boolean)).toThrow(
        DomainInvariantException,
      );
    });
  });

  // ─── stringList() ─────────────────────────────────────────────────────────

  describe('stringList()', () => {
    it('creates a STRING_LIST attribute', () => {
      const items = ['Fafnir Sword', 'Tyrant Cape'];
      const attr = ProductAttribute.stringList('equipped_items', items);
      expect(attr.key).toBe('equipped_items');
      expect(attr.type).toBe(AttributeValueType.STRING_LIST);
      expect(attr.stringListValue).toEqual(['Fafnir Sword', 'Tyrant Cape']);
    });

    it('trims whitespace from each element', () => {
      const attr = ProductAttribute.stringList('skills', ['  Heal  ', ' Buff ']);
      expect(attr.stringListValue).toEqual(['Heal', 'Buff']);
    });

    it('throws on empty array', () => {
      expect(() => ProductAttribute.stringList('items', [])).toThrow(DomainInvariantException);
    });

    it('throws when an element is empty', () => {
      expect(() => ProductAttribute.stringList('items', ['Sword', ''])).toThrow(
        DomainInvariantException,
      );
    });

    it('throws when an element is whitespace-only', () => {
      expect(() => ProductAttribute.stringList('items', ['Sword', '   '])).toThrow(
        DomainInvariantException,
      );
    });

    it('throws when array exceeds 20 elements', () => {
      const items = Array.from({ length: 21 }, (_, i) => `item_${i}`);
      expect(() => ProductAttribute.stringList('items', items)).toThrow(DomainInvariantException);
    });

    it('accepts exactly 20 elements', () => {
      const items = Array.from({ length: 20 }, (_, i) => `item_${i}`);
      const attr = ProductAttribute.stringList('items', items);
      expect(attr.stringListValue).toHaveLength(20);
    });

    it('throws when an element exceeds 200 characters', () => {
      const items = ['x'.repeat(201)];
      expect(() => ProductAttribute.stringList('items', items)).toThrow(DomainInvariantException);
    });

    it('does not mutate when the original array is modified', () => {
      const items = ['Sword', 'Shield'];
      const attr = ProductAttribute.stringList('items', items);
      items.push('Helmet');
      expect(attr.stringListValue).toEqual(['Sword', 'Shield']);
    });

    it('the returned list is frozen', () => {
      const attr = ProductAttribute.stringList('items', ['Sword']);
      expect(() => (attr.stringListValue as string[]).push('Hack')).toThrow();
    });
  });

  // ─── fromSnapshot() / toSnapshot() round-trip ────────────────────────────

  describe('fromSnapshot() / toSnapshot()', () => {
    it('round-trips a STRING attribute', () => {
      const original = ProductAttribute.string('server', 'Bera');
      const restored = ProductAttribute.fromSnapshot(original.toSnapshot());
      expect(restored.equals(original)).toBe(true);
    });

    it('round-trips a NUMBER attribute', () => {
      const original = ProductAttribute.number('level', 80);
      const restored = ProductAttribute.fromSnapshot(original.toSnapshot());
      expect(restored.equals(original)).toBe(true);
    });

    it('round-trips a BOOLEAN attribute', () => {
      const original = ProductAttribute.boolean('is_tradeable', true);
      const restored = ProductAttribute.fromSnapshot(original.toSnapshot());
      expect(restored.equals(original)).toBe(true);
    });

    it('round-trips a STRING_LIST attribute', () => {
      const original = ProductAttribute.stringList('skills', ['Heal', 'Buff']);
      const restored = ProductAttribute.fromSnapshot(original.toSnapshot());
      expect(restored.key).toBe(original.key);
      expect(restored.type).toBe(original.type);
      expect(restored.stringListValue).toEqual(original.stringListValue);
    });

    it('throws on unknown type in snapshot', () => {
      expect(() =>
        ProductAttribute.fromSnapshot({ key: 'x', type: 'UNKNOWN' as AttributeValueType, value: 1 }),
      ).toThrow(DomainInvariantException);
    });

    it('snapshot value is a defensive copy for string lists', () => {
      const attr = ProductAttribute.stringList('items', ['Sword']);
      const snap = attr.toSnapshot();
      (snap.value as string[]).push('Hack');
      expect(attr.stringListValue).toEqual(['Sword']);
    });
  });

  // ─── Typed accessors — type mismatch ─────────────────────────────────────

  describe('typed accessors — type mismatch', () => {
    it('throws when reading stringValue from a NUMBER attribute', () => {
      const attr = ProductAttribute.number('level', 80);
      expect(() => attr.stringValue).toThrow(DomainInvariantException);
    });

    it('throws when reading numberValue from a STRING attribute', () => {
      const attr = ProductAttribute.string('server', 'Bera');
      expect(() => attr.numberValue).toThrow(DomainInvariantException);
    });

    it('throws when reading booleanValue from a STRING attribute', () => {
      const attr = ProductAttribute.string('server', 'Bera');
      expect(() => attr.booleanValue).toThrow(DomainInvariantException);
    });

    it('throws when reading stringListValue from a NUMBER attribute', () => {
      const attr = ProductAttribute.number('level', 80);
      expect(() => attr.stringListValue).toThrow(DomainInvariantException);
    });
  });

  // ─── equals() ─────────────────────────────────────────────────────────────

  describe('equals()', () => {
    it('returns true for identical key, type, and value', () => {
      const a = ProductAttribute.number('level', 80);
      const b = ProductAttribute.number('level', 80);
      expect(a.equals(b)).toBe(true);
    });

    it('returns false for different keys', () => {
      const a = ProductAttribute.number('level', 80);
      const b = ProductAttribute.number('strength', 80);
      expect(a.equals(b)).toBe(false);
    });

    it('returns false for different values', () => {
      const a = ProductAttribute.number('level', 80);
      const b = ProductAttribute.number('level', 90);
      expect(a.equals(b)).toBe(false);
    });

    it('returns false for same key but different types', () => {
      const a = ProductAttribute.string('level', 'high');
      const b = ProductAttribute.number('level', 80);
      expect(a.equals(b)).toBe(false);
    });
  });

  // ─── rawValue accessor ────────────────────────────────────────────────────

  describe('rawValue', () => {
    it('returns the underlying value regardless of type', () => {
      expect(ProductAttribute.string('s', 'val').rawValue).toBe('val');
      expect(ProductAttribute.number('n', 42).rawValue).toBe(42);
      expect(ProductAttribute.boolean('b', true).rawValue).toBe(true);
      expect(ProductAttribute.stringList('l', ['a', 'b']).rawValue).toEqual(['a', 'b']);
    });
  });

  // ─── attributeKey accessor ────────────────────────────────────────────────

  describe('attributeKey', () => {
    it('returns the ProductAttributeKey value object', () => {
      const attr = ProductAttribute.string('server', 'Bera');
      expect(attr.attributeKey.value).toBe('server');
    });
  });
});
