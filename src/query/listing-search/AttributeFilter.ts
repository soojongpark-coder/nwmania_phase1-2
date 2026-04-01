/**
 * Operators for attribute-based filtering.
 *
 *   EQ       — exact match (string, number, boolean)
 *   GT / GTE — greater than / greater than or equal (number)
 *   LT / LTE — less than / less than or equal (number)
 *   IN       — value is one of the given set (string, number)
 *   CONTAINS — string list attribute contains the given element (string)
 */
export enum AttributeFilterOperator {
  EQ       = 'EQ',
  GT       = 'GT',
  GTE      = 'GTE',
  LT       = 'LT',
  LTE      = 'LTE',
  IN       = 'IN',
  CONTAINS = 'CONTAINS',
}

/** The value side of a filter — supports all attribute value types. */
export type AttributeFilterValue = string | number | boolean | readonly string[] | readonly number[];

/**
 * AttributeFilter — a single predicate on a product attribute.
 *
 * Multiple filters can be combined in a search criteria; they are ANDed
 * together (all must match for a listing to be included).
 *
 * @example
 * // Level >= 80
 * { key: 'level', operator: AttributeFilterOperator.GTE, value: 80 }
 *
 * // Server is one of Bera or Scania
 * { key: 'server_name', operator: AttributeFilterOperator.IN, value: ['Bera', 'Scania'] }
 *
 * // Has a specific skill in their skill list
 * { key: 'skills', operator: AttributeFilterOperator.CONTAINS, value: 'Heal' }
 */
export interface AttributeFilter {
  /** The attribute key to filter on. */
  readonly key: string;

  /** The comparison operator. */
  readonly operator: AttributeFilterOperator;

  /** The value to compare against. */
  readonly value: AttributeFilterValue;
}

// ─── Operator applicability ─────────────────────────────────────────────────

/** Operators valid for string attributes. */
export const STRING_OPERATORS: ReadonlySet<AttributeFilterOperator> = new Set([
  AttributeFilterOperator.EQ,
  AttributeFilterOperator.IN,
]);

/** Operators valid for number attributes. */
export const NUMBER_OPERATORS: ReadonlySet<AttributeFilterOperator> = new Set([
  AttributeFilterOperator.EQ,
  AttributeFilterOperator.GT,
  AttributeFilterOperator.GTE,
  AttributeFilterOperator.LT,
  AttributeFilterOperator.LTE,
  AttributeFilterOperator.IN,
]);

/** Operators valid for boolean attributes. */
export const BOOLEAN_OPERATORS: ReadonlySet<AttributeFilterOperator> = new Set([
  AttributeFilterOperator.EQ,
]);

/** Operators valid for string list attributes. */
export const STRING_LIST_OPERATORS: ReadonlySet<AttributeFilterOperator> = new Set([
  AttributeFilterOperator.CONTAINS,
]);
