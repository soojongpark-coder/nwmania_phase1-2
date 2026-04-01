import { ProductAttributeKey }       from './ProductAttributeKey.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

describe('ProductAttributeKey', () => {
  // ─── from() — happy path ──────────────────────────────────────────────────

  describe('from()', () => {
    it('creates a key from a valid lowercase string', () => {
      const key = ProductAttributeKey.from('level');
      expect(key.value).toBe('level');
    });

    it('accepts keys with underscores', () => {
      const key = ProductAttributeKey.from('server_name');
      expect(key.value).toBe('server_name');
    });

    it('accepts keys with digits after first letter', () => {
      const key = ProductAttributeKey.from('slot2_item');
      expect(key.value).toBe('slot2_item');
    });

    it('accepts single-character keys', () => {
      const key = ProductAttributeKey.from('x');
      expect(key.value).toBe('x');
    });

    it('trims leading and trailing whitespace', () => {
      const key = ProductAttributeKey.from('  level  ');
      expect(key.value).toBe('level');
    });

    it('accepts a key at exactly MAX_LENGTH characters', () => {
      const maxKey = 'a' + '_x'.repeat(49) + 'b'; // construct a valid long key
      const validLong = 'a'.repeat(ProductAttributeKey.MAX_LENGTH);
      const key = ProductAttributeKey.from(validLong);
      expect(key.value).toBe(validLong);
    });
  });

  // ─── from() — validation failures ────────────────────────────────────────

  describe('from() — validation', () => {
    it('throws on empty string', () => {
      expect(() => ProductAttributeKey.from('')).toThrow(DomainInvariantException);
    });

    it('throws on whitespace-only string', () => {
      expect(() => ProductAttributeKey.from('   ')).toThrow(DomainInvariantException);
    });

    it('throws on string exceeding MAX_LENGTH', () => {
      const tooLong = 'a'.repeat(ProductAttributeKey.MAX_LENGTH + 1);
      expect(() => ProductAttributeKey.from(tooLong)).toThrow(DomainInvariantException);
    });

    it('throws when key starts with a digit', () => {
      expect(() => ProductAttributeKey.from('2fast')).toThrow(DomainInvariantException);
    });

    it('throws when key starts with an underscore', () => {
      expect(() => ProductAttributeKey.from('_level')).toThrow(DomainInvariantException);
    });

    it('throws when key contains uppercase letters', () => {
      expect(() => ProductAttributeKey.from('serverName')).toThrow(DomainInvariantException);
    });

    it('throws when key contains spaces', () => {
      expect(() => ProductAttributeKey.from('server name')).toThrow(DomainInvariantException);
    });

    it('throws when key contains hyphens', () => {
      expect(() => ProductAttributeKey.from('server-name')).toThrow(DomainInvariantException);
    });

    it('throws when key contains dots', () => {
      expect(() => ProductAttributeKey.from('server.name')).toThrow(DomainInvariantException);
    });

    it('throws when key contains special characters', () => {
      expect(() => ProductAttributeKey.from('level!')).toThrow(DomainInvariantException);
    });
  });

  // ─── equals() ─────────────────────────────────────────────────────────────

  describe('equals()', () => {
    it('returns true for keys with the same value', () => {
      const a = ProductAttributeKey.from('level');
      const b = ProductAttributeKey.from('level');
      expect(a.equals(b)).toBe(true);
    });

    it('returns false for keys with different values', () => {
      const a = ProductAttributeKey.from('level');
      const b = ProductAttributeKey.from('server');
      expect(a.equals(b)).toBe(false);
    });

    it('returns true for the same instance', () => {
      const key = ProductAttributeKey.from('level');
      expect(key.equals(key)).toBe(true);
    });
  });

  // ─── toString() ───────────────────────────────────────────────────────────

  describe('toString()', () => {
    it('returns the raw key string', () => {
      const key = ProductAttributeKey.from('server_name');
      expect(key.toString()).toBe('server_name');
    });

    it('works in template literals', () => {
      const key = ProductAttributeKey.from('level');
      expect(`attr:${key}`).toBe('attr:level');
    });
  });
});
