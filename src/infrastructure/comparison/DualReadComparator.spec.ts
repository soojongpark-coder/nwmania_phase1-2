import { DualReadComparator } from './DualReadComparator';
import { ComparisonDiff }     from './model/ComparisonDiff';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function paths(diffs: ComparisonDiff[]): string[] {
  return diffs.map(d => d.path);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('DualReadComparator', () => {
  // ── Primitive equality ──────────────────────────────────────────────────────

  describe('primitive values', () => {
    it('returns no diffs when both sides are the same string', () => {
      expect(DualReadComparator.compare('hello', 'hello')).toHaveLength(0);
    });

    it('returns no diffs when both sides are the same number', () => {
      expect(DualReadComparator.compare(42, 42)).toHaveLength(0);
    });

    it('returns no diffs when both sides are the same boolean', () => {
      expect(DualReadComparator.compare(true, true)).toHaveLength(0);
    });

    it('returns no diffs when both sides are null', () => {
      expect(DualReadComparator.compare(null, null)).toHaveLength(0);
    });

    it('returns no diffs when both sides are undefined', () => {
      expect(DualReadComparator.compare(undefined, undefined)).toHaveLength(0);
    });

    it('returns a root diff when strings differ', () => {
      const diffs = DualReadComparator.compare('foo', 'bar');
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('(root)');
      expect(diffs[0].legacyValue).toBe('foo');
      expect(diffs[0].newValue).toBe('bar');
    });

    it('returns a root diff when numbers differ', () => {
      const diffs = DualReadComparator.compare(1, 2);
      expect(diffs[0].path).toBe('(root)');
      expect(diffs[0].legacyValue).toBe(1);
      expect(diffs[0].newValue).toBe(2);
    });

    it('returns a root diff when one side is null and the other is not', () => {
      const diffs = DualReadComparator.compare(null, 'value');
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('(root)');
      expect(diffs[0].legacyValue).toBeNull();
      expect(diffs[0].newValue).toBe('value');
    });

    it('returns a root diff when one side is undefined and the other is not', () => {
      const diffs = DualReadComparator.compare(undefined, 42);
      expect(diffs[0].legacyValue).toBeUndefined();
      expect(diffs[0].newValue).toBe(42);
    });

    it('returns a root diff when types differ (string vs number)', () => {
      const diffs = DualReadComparator.compare('1', 1 as unknown as string);
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('(root)');
    });
  });

  // ── Flat objects ────────────────────────────────────────────────────────────

  describe('flat plain objects', () => {
    it('returns no diffs when objects are deeply equal', () => {
      expect(DualReadComparator.compare({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toHaveLength(0);
    });

    it('returns a diff for the differing field', () => {
      const diffs = DualReadComparator.compare({ state: 'IN_PAYMENT' }, { state: 'PENDING' });
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('state');
      expect(diffs[0].legacyValue).toBe('IN_PAYMENT');
      expect(diffs[0].newValue).toBe('PENDING');
    });

    it('returns one diff per differing field', () => {
      const diffs = DualReadComparator.compare(
        { a: 1, b: 2 },
        { a: 9, b: 2 },
      );
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('a');
    });

    it('returns diffs for multiple differing fields', () => {
      const diffs = DualReadComparator.compare(
        { a: 1, b: 2, c: 3 },
        { a: 9, b: 8, c: 3 },
      );
      expect(paths(diffs)).toEqual(['a', 'b']);
    });

    it('reports a diff when a field is present on legacy but missing on new', () => {
      const diffs = DualReadComparator.compare(
        { a: 1, b: 2 },
        { a: 1 } as { a: number; b?: number },
      );
      expect(paths(diffs)).toContain('b');
      const bDiff = diffs.find(d => d.path === 'b')!;
      expect(bDiff.legacyValue).toBe(2);
      expect(bDiff.newValue).toBeUndefined();
    });

    it('reports a diff when a field is present on new but missing on legacy', () => {
      const diffs = DualReadComparator.compare(
        { a: 1 } as { a: number; b?: number },
        { a: 1, b: 99 },
      );
      expect(paths(diffs)).toContain('b');
      const bDiff = diffs.find(d => d.path === 'b')!;
      expect(bDiff.legacyValue).toBeUndefined();
      expect(bDiff.newValue).toBe(99);
    });
  });

  // ── Nested objects ──────────────────────────────────────────────────────────

  describe('nested objects', () => {
    it('uses dot-notation for nested field paths', () => {
      const diffs = DualReadComparator.compare(
        { trade: { state: 'A' } },
        { trade: { state: 'B' } },
      );
      expect(paths(diffs)).toEqual(['trade.state']);
    });

    it('uses deep dot-notation for multiply nested fields', () => {
      const diffs = DualReadComparator.compare(
        { trade: { buyer: { id: '1' } } },
        { trade: { buyer: { id: '2' } } },
      );
      expect(paths(diffs)).toEqual(['trade.buyer.id']);
    });

    it('returns no diffs for equal nested objects', () => {
      const obj = { a: { b: { c: 42 } } };
      expect(DualReadComparator.compare(obj, { ...obj })).toHaveLength(0);
    });

    it('correctly handles multiple nested differences', () => {
      const diffs = DualReadComparator.compare(
        { trade: { state: 'A', amount: 100 } },
        { trade: { state: 'B', amount: 200 } },
      );
      expect(paths(diffs)).toEqual(['trade.state', 'trade.amount']);
    });
  });

  // ── Arrays ──────────────────────────────────────────────────────────────────

  describe('arrays', () => {
    it('returns no diffs for equal arrays of primitives', () => {
      expect(DualReadComparator.compare([1, 2, 3], [1, 2, 3])).toHaveLength(0);
    });

    it('returns a diff for a differing element at the correct index', () => {
      const diffs = DualReadComparator.compare([1, 2, 3], [1, 9, 3]);
      expect(paths(diffs)).toEqual(['[1]']);
      expect(diffs[0].legacyValue).toBe(2);
      expect(diffs[0].newValue).toBe(9);
    });

    it('reports a diff when legacy array is longer', () => {
      const diffs = DualReadComparator.compare([1, 2, 3], [1, 2]);
      expect(paths(diffs)).toContain('[2]');
      const d = diffs.find(d => d.path === '[2]')!;
      expect(d.legacyValue).toBe(3);
      expect(d.newValue).toBeUndefined();
    });

    it('reports a diff when new array is longer', () => {
      const diffs = DualReadComparator.compare([1], [1, 99]);
      expect(paths(diffs)).toContain('[1]');
      const d = diffs.find(d => d.path === '[1]')!;
      expect(d.legacyValue).toBeUndefined();
      expect(d.newValue).toBe(99);
    });

    it('uses bracket-notation inside an object path', () => {
      const diffs = DualReadComparator.compare(
        { items: ['a', 'b'] },
        { items: ['a', 'X'] },
      );
      expect(paths(diffs)).toEqual(['items[1]']);
    });

    it('recurses into objects inside arrays', () => {
      const diffs = DualReadComparator.compare(
        { items: [{ name: 'foo', price: 10 }] },
        { items: [{ name: 'foo', price: 99 }] },
      );
      expect(paths(diffs)).toEqual(['items[0].price']);
    });

    it('reports a root diff when one side is an array and the other is an object', () => {
      const diffs = DualReadComparator.compare(
        [1, 2],
        { 0: 1, 1: 2 } as unknown as number[],
      );
      expect(diffs).toHaveLength(1);
      expect(diffs[0].path).toBe('(root)');
    });
  });

  // ── Type mismatch at node level ─────────────────────────────────────────────

  describe('type mismatches', () => {
    it('emits a single diff when a field changes from object to primitive', () => {
      const diffs = DualReadComparator.compare(
        { nested: { a: 1 } },
        { nested: 'string' as unknown as { a: number } },
      );
      expect(paths(diffs)).toEqual(['nested']);
    });

    it('emits a single diff when a field changes from array to object', () => {
      const diffs = DualReadComparator.compare(
        { items: [1, 2] },
        { items: { 0: 1 } as unknown as number[] },
      );
      expect(paths(diffs)).toEqual(['items']);
    });
  });

  // ── Non-serialisable values ─────────────────────────────────────────────────

  describe('non-serialisable values', () => {
    it('replaces function values with [non-serialisable]', () => {
      const fn1 = () => 'a';
      const fn2 = () => 'b';
      const diffs = DualReadComparator.compare(fn1, fn2);
      expect(diffs[0].legacyValue).toBe('[non-serialisable]');
      expect(diffs[0].newValue).toBe('[non-serialisable]');
    });

    it('returns no diffs when both function references are the same', () => {
      const fn = () => 'same';
      expect(DualReadComparator.compare(fn, fn)).toHaveLength(0);
    });
  });

  // ── Path called with explicit prefix ───────────────────────────────────────

  describe('explicit path prefix (internal recursion)', () => {
    it('prepends the supplied path prefix to all emitted diff paths', () => {
      const diffs = DualReadComparator.compare({ x: 1 }, { x: 2 }, 'parent');
      expect(paths(diffs)).toEqual(['parent.x']);
    });

    it('uses the supplied path as-is when the diff is at the leaf', () => {
      const diffs = DualReadComparator.compare(1, 2, 'some.path');
      expect(paths(diffs)).toEqual(['some.path']);
    });
  });

  // ── Realistic DTO shapes ────────────────────────────────────────────────────

  describe('realistic DTO shapes', () => {
    interface TradeDto {
      id:       string;
      state:    string;
      amount:   number;
      buyer:    { id: string; username: string };
      tags:     string[];
    }

    const base: TradeDto = {
      id:     'trade-001',
      state:  'COMPLETED',
      amount: 50000,
      buyer:  { id: 'usr-001', username: 'alpha' },
      tags:   ['item', 'cash'],
    };

    it('returns no diffs for identical DTOs', () => {
      expect(DualReadComparator.compare(base, { ...base, buyer: { ...base.buyer }, tags: [...base.tags] }))
        .toHaveLength(0);
    });

    it('detects a state change', () => {
      const diffs = DualReadComparator.compare(base, { ...base, state: 'PENDING' });
      expect(paths(diffs)).toEqual(['state']);
    });

    it('detects a nested buyer.username change', () => {
      const diffs = DualReadComparator.compare(
        base,
        { ...base, buyer: { ...base.buyer, username: 'beta' } },
      );
      expect(paths(diffs)).toEqual(['buyer.username']);
    });

    it('detects a tag change inside an array', () => {
      const diffs = DualReadComparator.compare(
        base,
        { ...base, tags: ['item', 'gold'] },
      );
      expect(paths(diffs)).toEqual(['tags[1]']);
    });

    it('reports multiple simultaneous field differences', () => {
      const diffs = DualReadComparator.compare(
        base,
        { ...base, state: 'PENDING', amount: 1 },
      );
      expect(new Set(paths(diffs))).toEqual(new Set(['state', 'amount']));
    });
  });
});
