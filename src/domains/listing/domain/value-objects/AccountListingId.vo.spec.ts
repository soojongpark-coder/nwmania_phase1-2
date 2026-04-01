import { AccountListingId }          from './AccountListingId.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('AccountListingId', () => {
  describe('generate()', () => {
    it('produces a valid UUID v4', () => {
      expect(AccountListingId.generate().value).toMatch(UUID_V4_PATTERN);
    });

    it('produces unique values', () => {
      const ids = new Set(Array.from({ length: 20 }, () => AccountListingId.generate().value));
      expect(ids.size).toBe(20);
    });
  });

  describe('from()', () => {
    it('accepts a valid UUID v4', () => {
      const raw = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      expect(AccountListingId.from(raw).value).toBe(raw);
    });

    it('throws on empty string', () => {
      expect(() => AccountListingId.from('')).toThrow(DomainInvariantException);
    });

    it('throws on non-UUID', () => {
      expect(() => AccountListingId.from('not-a-uuid')).toThrow(DomainInvariantException);
    });

    it('throws on UUID v1', () => {
      expect(() => AccountListingId.from('550e8400-e29b-11d4-a716-446655440000')).toThrow(
        DomainInvariantException,
      );
    });
  });

  describe('equals()', () => {
    it('returns true for same value', () => {
      const raw = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      expect(AccountListingId.from(raw).equals(AccountListingId.from(raw))).toBe(true);
    });

    it('returns false for different values', () => {
      const a = AccountListingId.generate();
      const b = AccountListingId.generate();
      expect(a.equals(b)).toBe(false);
    });
  });

  describe('toString()', () => {
    it('returns the raw UUID string', () => {
      const id = AccountListingId.generate();
      expect(`${id}`).toBe(id.value);
    });
  });
});
