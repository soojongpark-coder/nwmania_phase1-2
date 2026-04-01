import { DisputeId }                from './DisputeId.vo';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('DisputeId', () => {
  describe('generate()', () => {
    it('produces a valid UUID v4', () => {
      expect(DisputeId.generate().value).toMatch(UUID_V4);
    });

    it('produces unique values', () => {
      const ids = new Set(Array.from({ length: 20 }, () => DisputeId.generate().value));
      expect(ids.size).toBe(20);
    });
  });

  describe('from()', () => {
    it('accepts a valid UUID v4', () => {
      const raw = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      expect(DisputeId.from(raw).value).toBe(raw);
    });

    it('throws on empty string', () => {
      expect(() => DisputeId.from('')).toThrow(DomainInvariantException);
    });

    it('throws on UUID v1', () => {
      expect(() => DisputeId.from('550e8400-e29b-11d4-a716-446655440000')).toThrow(DomainInvariantException);
    });
  });

  describe('equals()', () => {
    it('returns true for same value', () => {
      const raw = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      expect(DisputeId.from(raw).equals(DisputeId.from(raw))).toBe(true);
    });

    it('returns false for different values', () => {
      expect(DisputeId.generate().equals(DisputeId.generate())).toBe(false);
    });
  });

  describe('toString()', () => {
    it('returns the raw UUID', () => {
      const id = DisputeId.generate();
      expect(`${id}`).toBe(id.value);
    });
  });
});
