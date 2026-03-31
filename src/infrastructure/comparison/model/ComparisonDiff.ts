/**
 * ComparisonDiff — a single field-level disagreement between the legacy and
 * new platform read results.
 *
 * ─── Path format ──────────────────────────────────────────────────────────────
 *
 *   Object fields : 'trade.state', 'payment.amount'
 *   Nested fields : 'trade.buyer.id', 'items[0].name'
 *   Array elements: 'transactions[2].status'
 *   Root mismatch : '(root)'  — used when the values are non-decomposable
 *                              (primitives, arrays compared as a unit, or
 *                               a type change at the top level)
 *
 * ─── Value types ──────────────────────────────────────────────────────────────
 *
 *   `legacyValue` and `newValue` are typed as `unknown` because the comparator
 *   is generic — it accepts any DTO shape. Callers consuming diffs for display
 *   or assertion should cast to the expected type.
 *
 *   In structured log output both values are serialised by Pino as JSON, so
 *   they are safe to log directly without further transformation.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * // Example diffs from a trade read:
 * [
 *   { path: 'trade.state',   legacyValue: 'IN_PAYMENT', newValue: 'PENDING'  },
 *   { path: 'payment.amount', legacyValue: 50000,       newValue: 49999      },
 * ]
 */
export interface ComparisonDiff {
  /**
   * Dot-notation path to the field that differs.
   * Array indices use bracket notation: `items[0].price`.
   * `'(root)'` indicates the entire value differs and cannot be decomposed further.
   */
  readonly path: string;

  /**
   * The value returned by the legacy platform reader for this field.
   * `undefined` means the field was absent in the legacy result.
   */
  readonly legacyValue: unknown;

  /**
   * The value returned by the new platform reader for this field.
   * `undefined` means the field was absent in the new platform result.
   */
  readonly newValue: unknown;
}
