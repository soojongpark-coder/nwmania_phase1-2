import {
  AttributeFilterOperator,
  STRING_OPERATORS,
  NUMBER_OPERATORS,
  BOOLEAN_OPERATORS,
  STRING_LIST_OPERATORS,
} from './AttributeFilter';

describe('AttributeFilter operator sets', () => {
  describe('STRING_OPERATORS', () => {
    it('includes EQ and IN', () => {
      expect(STRING_OPERATORS.has(AttributeFilterOperator.EQ)).toBe(true);
      expect(STRING_OPERATORS.has(AttributeFilterOperator.IN)).toBe(true);
    });

    it('excludes numeric comparison operators', () => {
      expect(STRING_OPERATORS.has(AttributeFilterOperator.GT)).toBe(false);
      expect(STRING_OPERATORS.has(AttributeFilterOperator.LT)).toBe(false);
    });

    it('excludes CONTAINS', () => {
      expect(STRING_OPERATORS.has(AttributeFilterOperator.CONTAINS)).toBe(false);
    });
  });

  describe('NUMBER_OPERATORS', () => {
    it('includes all comparison operators', () => {
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.EQ)).toBe(true);
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.GT)).toBe(true);
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.GTE)).toBe(true);
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.LT)).toBe(true);
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.LTE)).toBe(true);
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.IN)).toBe(true);
    });

    it('excludes CONTAINS', () => {
      expect(NUMBER_OPERATORS.has(AttributeFilterOperator.CONTAINS)).toBe(false);
    });
  });

  describe('BOOLEAN_OPERATORS', () => {
    it('includes only EQ', () => {
      expect(BOOLEAN_OPERATORS.has(AttributeFilterOperator.EQ)).toBe(true);
      expect(BOOLEAN_OPERATORS.size).toBe(1);
    });
  });

  describe('STRING_LIST_OPERATORS', () => {
    it('includes only CONTAINS', () => {
      expect(STRING_LIST_OPERATORS.has(AttributeFilterOperator.CONTAINS)).toBe(true);
      expect(STRING_LIST_OPERATORS.size).toBe(1);
    });
  });
});
