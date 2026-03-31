import { ComparisonDiff } from './model/ComparisonDiff';

/**
 * DualReadComparator — pure, recursive field-level diff utility.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Given two values of any shape (plain objects, arrays, primitives), produces
 *   an ordered array of `ComparisonDiff` entries describing every field that
 *   disagrees between the legacy and new platform results.
 *
 *   Used internally by `DualReadComparisonService`. Exposed as a static class so
 *   it can be unit-tested independently and used directly in test assertions.
 *
 * ─── Comparison rules ─────────────────────────────────────────────────────────
 *
 *   1. Primitives (string, number, boolean, bigint, symbol, null, undefined):
 *      Strict equality (`===`). A single diff is emitted at the current path if
 *      they differ.
 *
 *   2. Plain objects (`typeof === 'object'`, not null, not array):
 *      The union of keys from both sides is iterated. For each key a recursive
 *      call is made at `<path>.<key>`. Missing keys on either side produce an
 *      `undefined` value for that side.
 *
 *   3. Arrays:
 *      The longer of the two lengths bounds the iteration. Each index is compared
 *      recursively at `<path>[<i>]`. Missing elements on the shorter side produce
 *      `undefined`.
 *
 *   4. Functions, Symbols, WeakMaps, etc.:
 *      Compared with `===`. If they differ a diff is emitted with
 *      `legacyValue`/`newValue` set to the string `'[non-serialisable]'`.
 *
 *   5. Root call:
 *      Pass `''` (empty string) as the initial path. The comparator translates an
 *      empty-string path to `'(root)'` in the emitted diff.
 *
 * ─── Non-goals ────────────────────────────────────────────────────────────────
 *
 *   - Does NOT handle circular references (not expected in DTO shapes).
 *   - Does NOT sort object keys before comparing (insertion order is used).
 *   - Does NOT normalise types (e.g. `'1'` vs `1` will always differ).
 *
 * @example
 * const diffs = DualReadComparator.compare(
 *   { state: 'IN_PAYMENT', amount: 100 },
 *   { state: 'PENDING',    amount: 100 },
 * );
 * // → [{ path: 'state', legacyValue: 'IN_PAYMENT', newValue: 'PENDING' }]
 */
export class DualReadComparator {
  // Static-only utility — never instantiated.
  private constructor() {}

  /**
   * Compute the diff between `legacy` and `newValue`.
   *
   * @param legacy   — Result from the legacy platform reader.
   * @param newValue — Result from the new platform reader.
   * @param _path    — Internal: dot-notation prefix accumulated during recursion.
   *                   Callers should omit this parameter (defaults to `''`).
   * @returns          Array of field-level diffs. Empty means no differences.
   */
  static compare(legacy: unknown, newValue: unknown, _path = ''): ComparisonDiff[] {
    // Both sides identical — no diff.
    if (legacy === newValue) return [];

    // Both null/undefined but already checked === above, so they can't be equal here.
    // Handle the case where one side is null/undefined and the other isn't.
    if (legacy === null || legacy === undefined || newValue === null || newValue === undefined) {
      return [DualReadComparator._leaf(_path, legacy, newValue)];
    }

    const legacyIsArray = Array.isArray(legacy);
    const newIsArray    = Array.isArray(newValue);

    // Type mismatch at this node (e.g. object vs array, object vs string).
    if (typeof legacy !== typeof newValue || legacyIsArray !== newIsArray) {
      return [DualReadComparator._leaf(_path, legacy, newValue)];
    }

    // Arrays — recurse by index.
    if (legacyIsArray && newIsArray) {
      return DualReadComparator._diffArrays(
        legacy as unknown[],
        newValue as unknown[],
        _path,
      );
    }

    // Plain objects — recurse by key.
    if (typeof legacy === 'object') {
      return DualReadComparator._diffObjects(
        legacy as Record<string, unknown>,
        newValue as Record<string, unknown>,
        _path,
      );
    }

    // Primitives (string, number, boolean, bigint) that are not equal.
    return [DualReadComparator._leaf(_path, legacy, newValue)];
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  private static _diffObjects(
    legacy: Record<string, unknown>,
    newValue: Record<string, unknown>,
    path: string,
  ): ComparisonDiff[] {
    const diffs: ComparisonDiff[] = [];
    const keys = new Set([...Object.keys(legacy), ...Object.keys(newValue)]);

    for (const key of keys) {
      const childPath = path === '' ? key : `${path}.${key}`;
      const childDiffs = DualReadComparator.compare(legacy[key], newValue[key], childPath);
      diffs.push(...childDiffs);
    }

    return diffs;
  }

  private static _diffArrays(
    legacy: unknown[],
    newValue: unknown[],
    path: string,
  ): ComparisonDiff[] {
    const diffs: ComparisonDiff[] = [];
    const len = Math.max(legacy.length, newValue.length);

    for (let i = 0; i < len; i++) {
      const childPath = `${path}[${i}]`;
      const childDiffs = DualReadComparator.compare(legacy[i], newValue[i], childPath);
      diffs.push(...childDiffs);
    }

    return diffs;
  }

  /**
   * Build a leaf diff entry, normalising an empty path to `'(root)'` and
   * replacing non-serialisable values with a safe placeholder string.
   */
  private static _leaf(path: string, legacyValue: unknown, newValue: unknown): ComparisonDiff {
    return {
      path: path === '' ? '(root)' : path,
      legacyValue: DualReadComparator._serialisable(legacyValue),
      newValue:    DualReadComparator._serialisable(newValue),
    };
  }

  /**
   * Return the value unchanged unless it is a non-serialisable type, in which
   * case return the placeholder string `'[non-serialisable]'`.
   */
  private static _serialisable(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    const t = typeof value;
    if (t === 'string' || t === 'number' || t === 'boolean' || t === 'bigint') return value;
    if (t === 'object') return value;     // array or plain object — fine to return
    return '[non-serialisable]';           // function, symbol, etc.
  }
}
