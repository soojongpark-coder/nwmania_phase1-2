/**
 * AttributeValueType — classifies the data type of a product attribute value.
 *
 * Used by ProductAttribute to enforce type-safe construction and serialization.
 * Each type has its own validation rules (max length, allowed range, etc.)
 * defined in the ProductAttribute value object.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   STRING       — free-text value (e.g. server name, class name)
 *   NUMBER       — numeric value (e.g. level, enhancement tier)
 *   BOOLEAN      — true/false flag (e.g. is_tradeable, has_pet)
 *   STRING_LIST  — ordered list of strings (e.g. equipped_items, unlocked_skills)
 */
export enum AttributeValueType {
  /** Free-text value. Max 500 characters. */
  STRING      = 'STRING',

  /** Numeric value. Must be finite (no NaN, no Infinity). */
  NUMBER      = 'NUMBER',

  /** Boolean flag. Must be an actual boolean, not a truthy/falsy coercion. */
  BOOLEAN     = 'BOOLEAN',

  /** Ordered list of strings. Max 20 elements, each max 200 characters. */
  STRING_LIST = 'STRING_LIST',
}
