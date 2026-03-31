import { ListingId }              from './ListingId.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * ListingId value object tests.
 *
 * Tests cover:
 *   - generate()  — produces a fresh valid UUID each call
 *   - from()      — accepts valid UUIDs, rejects invalid inputs
 *   - equals()    — structural equality by value
 *   - toString()  — round-trips cleanly
 */
describe('ListingId', () => {
  // ─── generate() ─────────────────────────────────────────────────────────────

  describe('generate()', () => {
    it('returns a ListingId instance', () => {
      expect(ListingId.generate()).toBeInstanceOf(ListingId);
    });

    it('produces a non-empty value', () => {
      expect(ListingId.generate().value).toBeTruthy();
    });

    it('produces a valid UUID v4 on every call', () => {
      const uuidV4Pattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      for (let i = 0; i < 20; i++) {
        expect(ListingId.generate().value).toMatch(uuidV4Pattern);
      }
    });

    it('produces a unique value on each call', () => {
      const ids = new Set(Array.from({ length: 100 }, () => ListingId.generate().value));
      expect(ids.size).toBe(100);
    });
  });

  // ─── from() ─────────────────────────────────────────────────────────────────

  describe('from()', () => {
    const VALID_UUID = '550e8400-e29b-41d4-a716-446655440000';

    it('accepts a valid UUID v4 string', () => {
      expect(() => ListingId.from(VALID_UUID)).not.toThrow();
    });

    it('returns the same value that was passed in', () => {
      expect(ListingId.from(VALID_UUID).value).toBe(VALID_UUID);
    });

    it('is case-insensitive for hex digits', () => {
      const upper = VALID_UUID.toUpperCase();
      expect(() => ListingId.from(upper)).not.toThrow();
    });

    it('throws DomainInvariantException for an empty string', () => {
      expect(() => ListingId.from('')).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a plain string', () => {
      expect(() => ListingId.from('not-a-uuid')).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a UUID v1 string', () => {
      // UUID v1 has a "1" in the version nibble
      expect(() => ListingId.from('550e8400-e29b-11d4-a716-446655440000')).toThrow(
        DomainInvariantException,
      );
    });

    it('throws DomainInvariantException for a numeric string', () => {
      expect(() => ListingId.from('12345')).toThrow(DomainInvariantException);
    });

    it('error message includes the invalid value', () => {
      expect(() => ListingId.from('bad-input')).toThrow(/bad-input/);
    });
  });

  // ─── equals() ───────────────────────────────────────────────────────────────

  describe('equals()', () => {
    const UUID_A = '550e8400-e29b-41d4-a716-446655440000';
    const UUID_B = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';

    it('returns true for two ListingIds with the same value', () => {
      expect(ListingId.from(UUID_A).equals(ListingId.from(UUID_A))).toBe(true);
    });

    it('returns false for two ListingIds with different values', () => {
      // UUID_B is a UUID v1 but we're just testing equals() here, not from()
      const idA = ListingId.generate();
      const idB = ListingId.generate();
      expect(idA.equals(idB)).toBe(false);
    });

    it('a generated id equals itself', () => {
      const id = ListingId.generate();
      expect(id.equals(id)).toBe(true);
    });
  });

  // ─── toString() ─────────────────────────────────────────────────────────────

  describe('toString()', () => {
    it('returns the same string as .value', () => {
      const id = ListingId.generate();
      expect(id.toString()).toBe(id.value);
    });

    it('works in template literals', () => {
      const id = ListingId.generate();
      expect(`id=${id}`).toBe(`id=${id.value}`);
    });
  });
});
