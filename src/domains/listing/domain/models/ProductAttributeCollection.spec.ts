import {
  ProductAttributeCollection,
  MAX_ATTRIBUTES,
}                                    from './ProductAttributeCollection';
import { ProductAttribute }          from '../value-objects/ProductAttribute.vo';
import { AttributeValueType }        from '../enums/AttributeValueType.enum';
import {
  DuplicateAttributeKeyException,
  AttributeCollectionLimitExceededException,
}                                    from '../exceptions/ListingExceptions';

// ─── Helpers ────────────────────────────���───────────────────��───────────────

function strAttr(key: string, value: string): ProductAttribute {
  return ProductAttribute.string(key, value);
}

function numAttr(key: string, value: number): ProductAttribute {
  return ProductAttribute.number(key, value);
}

// ─── Tests ─────────────────────────────────���──────────────────────��─────────

describe('ProductAttributeCollection', () => {
  // ─── empty() ─────────────────────────────────────────��──────────────────

  describe('empty()', () => {
    it('creates a collection with size 0', () => {
      const col = ProductAttributeCollection.empty();
      expect(col.size).toBe(0);
    });

    it('reports isEmpty as true', () => {
      expect(ProductAttributeCollection.empty().isEmpty).toBe(true);
    });

    it('getAll returns an empty array', () => {
      expect(ProductAttributeCollection.empty().getAll()).toEqual([]);
    });

    it('keys returns an empty array', () => {
      expect(ProductAttributeCollection.empty().keys()).toEqual([]);
    });
  });

  // ─── from() ───────────��──────────────────────────────────���──────────────

  describe('from()', () => {
    it('constructs from an array of attributes', () => {
      const col = ProductAttributeCollection.from([
        strAttr('server', 'Bera'),
        numAttr('level', 80),
      ]);
      expect(col.size).toBe(2);
      expect(col.has('server')).toBe(true);
      expect(col.has('level')).toBe(true);
    });

    it('throws DuplicateAttributeKeyException on duplicate keys', () => {
      expect(() =>
        ProductAttributeCollection.from([
          strAttr('server', 'Bera'),
          strAttr('server', 'Scania'),
        ]),
      ).toThrow(DuplicateAttributeKeyException);
    });

    it('throws when exceeding MAX_ATTRIBUTES', () => {
      const attrs = Array.from({ length: MAX_ATTRIBUTES + 1 }, (_, i) =>
        strAttr(`key_${String(i).padStart(3, '0')}`, `val_${i}`),
      );
      expect(() => ProductAttributeCollection.from(attrs)).toThrow(
        AttributeCollectionLimitExceededException,
      );
    });

    it('accepts exactly MAX_ATTRIBUTES attributes', () => {
      const attrs = Array.from({ length: MAX_ATTRIBUTES }, (_, i) =>
        strAttr(`key_${String(i).padStart(3, '0')}`, `val_${i}`),
      );
      const col = ProductAttributeCollection.from(attrs);
      expect(col.size).toBe(MAX_ATTRIBUTES);
    });
  });

  // ─── fromSnapshots() ─────────────���─────────────────────────────────────

  describe('fromSnapshots()', () => {
    it('round-trips through toSnapshots', () => {
      const original = ProductAttributeCollection.from([
        strAttr('server', 'Bera'),
        numAttr('level', 80),
      ]);
      const restored = ProductAttributeCollection.fromSnapshots(original.toSnapshots());
      expect(restored.equals(original)).toBe(true);
    });
  });

  // ─── get() ─────────────���──────────────────────────��─────────────────────

  describe('get()', () => {
    it('returns the attribute for an existing key', () => {
      const col = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const attr = col.get('server');
      expect(attr).toBeDefined();
      expect(attr!.stringValue).toBe('Bera');
    });

    it('returns undefined for a missing key', () => {
      const col = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      expect(col.get('level')).toBeUndefined();
    });
  });

  // ─── has() ─────────────────────────────────────��────────────────────────

  describe('has()', () => {
    it('returns true for existing key', () => {
      const col = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      expect(col.has('server')).toBe(true);
    });

    it('returns false for missing key', () => {
      const col = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      expect(col.has('level')).toBe(false);
    });
  });

  // ─── set() ─────────────────────────────���────────────────────────────────

  describe('set()', () => {
    it('adds a new attribute and returns a new collection', () => {
      const original = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const updated  = original.set(numAttr('level', 80));
      expect(updated.size).toBe(2);
      expect(updated.has('level')).toBe(true);
    });

    it('replaces an existing attribute', () => {
      const original = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const updated  = original.set(strAttr('server', 'Scania'));
      expect(updated.size).toBe(1);
      expect(updated.get('server')!.stringValue).toBe('Scania');
    });

    it('does not mutate the original collection', () => {
      const original = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      original.set(numAttr('level', 80));
      expect(original.size).toBe(1);
      expect(original.has('level')).toBe(false);
    });

    it('throws when adding would exceed MAX_ATTRIBUTES', () => {
      const attrs = Array.from({ length: MAX_ATTRIBUTES }, (_, i) =>
        strAttr(`key_${String(i).padStart(3, '0')}`, `val_${i}`),
      );
      const full = ProductAttributeCollection.from(attrs);
      expect(() => full.set(strAttr('overflow', 'x'))).toThrow(
        AttributeCollectionLimitExceededException,
      );
    });

    it('allows replacing when at MAX_ATTRIBUTES (no size increase)', () => {
      const attrs = Array.from({ length: MAX_ATTRIBUTES }, (_, i) =>
        strAttr(`key_${String(i).padStart(3, '0')}`, `val_${i}`),
      );
      const full = ProductAttributeCollection.from(attrs);
      const updated = full.set(strAttr('key_000', 'replaced'));
      expect(updated.size).toBe(MAX_ATTRIBUTES);
      expect(updated.get('key_000')!.stringValue).toBe('replaced');
    });
  });

  // ─── remove() ───────────────��───────────────────────────────────────────

  describe('remove()', () => {
    it('removes an existing key and returns a new collection', () => {
      const original = ProductAttributeCollection.from([
        strAttr('server', 'Bera'),
        numAttr('level', 80),
      ]);
      const updated = original.remove('server');
      expect(updated.size).toBe(1);
      expect(updated.has('server')).toBe(false);
    });

    it('returns the same instance when key is not present', () => {
      const original = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const result   = original.remove('missing');
      expect(result).toBe(original);
    });

    it('does not mutate the original collection', () => {
      const original = ProductAttributeCollection.from([
        strAttr('server', 'Bera'),
        numAttr('level', 80),
      ]);
      original.remove('server');
      expect(original.size).toBe(2);
    });
  });

  // ─── merge() ─────────────────��───────────────────────────��──────────────

  describe('merge()', () => {
    it('combines non-overlapping collections', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([numAttr('level', 80)]);
      const merged = a.merge(b);
      expect(merged.size).toBe(2);
      expect(merged.has('server')).toBe(true);
      expect(merged.has('level')).toBe(true);
    });

    it('other wins on key conflicts', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([strAttr('server', 'Scania')]);
      const merged = a.merge(b);
      expect(merged.get('server')!.stringValue).toBe('Scania');
    });

    it('throws when merged result exceeds MAX_ATTRIBUTES', () => {
      const half = Math.ceil(MAX_ATTRIBUTES / 2) + 1;
      const a = ProductAttributeCollection.from(
        Array.from({ length: half }, (_, i) => strAttr(`a_${String(i).padStart(3, '0')}`, 'v')),
      );
      const b = ProductAttributeCollection.from(
        Array.from({ length: half }, (_, i) => strAttr(`b_${String(i).padStart(3, '0')}`, 'v')),
      );
      expect(() => a.merge(b)).toThrow(AttributeCollectionLimitExceededException);
    });

    it('does not mutate either original collection', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([numAttr('level', 80)]);
      a.merge(b);
      expect(a.size).toBe(1);
      expect(b.size).toBe(1);
    });
  });

  // ─── clear() ─────────────���──────────────────────────────────────────────

  describe('clear()', () => {
    it('returns an empty collection', () => {
      const col = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const cleared = col.clear();
      expect(cleared.isEmpty).toBe(true);
    });
  });

  // ─── equals() ─────────────��─────────────────────────────────���───────────

  describe('equals()', () => {
    it('returns true for collections with the same attributes', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      const b = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      expect(a.equals(b)).toBe(true);
    });

    it('returns true regardless of insertion order', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      const b = ProductAttributeCollection.from([numAttr('level', 80), strAttr('server', 'Bera')]);
      expect(a.equals(b)).toBe(true);
    });

    it('returns false for different attributes', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([strAttr('server', 'Scania')]);
      expect(a.equals(b)).toBe(false);
    });

    it('returns false for different sizes', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      expect(a.equals(b)).toBe(false);
    });

    it('returns true for two empty collections', () => {
      expect(ProductAttributeCollection.empty().equals(ProductAttributeCollection.empty())).toBe(true);
    });
  });

  // ─── diff() ─────────────────────────────────────────────────────────────

  describe('diff()', () => {
    it('detects added attributes', () => {
      const before = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const after  = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      const d = before.diff(after);
      expect(d.added).toHaveLength(1);
      expect(d.added[0].key).toBe('level');
      expect(d.removed).toHaveLength(0);
      expect(d.updated).toHaveLength(0);
    });

    it('detects removed attributes', () => {
      const before = ProductAttributeCollection.from([strAttr('server', 'Bera'), numAttr('level', 80)]);
      const after  = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const d = before.diff(after);
      expect(d.removed).toHaveLength(1);
      expect(d.removed[0].key).toBe('level');
      expect(d.added).toHaveLength(0);
      expect(d.updated).toHaveLength(0);
    });

    it('detects updated attributes', () => {
      const before = ProductAttributeCollection.from([numAttr('level', 80)]);
      const after  = ProductAttributeCollection.from([numAttr('level', 90)]);
      const d = before.diff(after);
      expect(d.updated).toHaveLength(1);
      expect(d.updated[0].key).toBe('level');
      expect(d.updated[0].oldValue.value).toBe(80);
      expect(d.updated[0].newValue.value).toBe(90);
      expect(d.added).toHaveLength(0);
      expect(d.removed).toHaveLength(0);
    });

    it('returns empty diff for equal collections', () => {
      const a = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const b = ProductAttributeCollection.from([strAttr('server', 'Bera')]);
      const d = a.diff(b);
      expect(d.added).toHaveLength(0);
      expect(d.removed).toHaveLength(0);
      expect(d.updated).toHaveLength(0);
    });
  });

  // ─── toSnapshots() ────��────────────────────────────────────────────────

  describe('toSnapshots()', () => {
    it('produces snapshots sorted by key', () => {
      const col = ProductAttributeCollection.from([
        numAttr('level', 80),
        strAttr('class_name', 'Warrior'),
        strAttr('server', 'Bera'),
      ]);
      const snaps = col.toSnapshots();
      expect(snaps.map((s) => s.key)).toEqual(['class_name', 'level', 'server']);
    });

    it('produces an empty array for an empty collection', () => {
      expect(ProductAttributeCollection.empty().toSnapshots()).toEqual([]);
    });

    it('snapshot values match their attribute types', () => {
      const col = ProductAttributeCollection.from([
        numAttr('level', 80),
        strAttr('server', 'Bera'),
        ProductAttribute.boolean('is_tradeable', true),
      ]);
      const snaps = col.toSnapshots();
      const serverSnap = snaps.find((s) => s.key === 'server')!;
      expect(serverSnap.type).toBe(AttributeValueType.STRING);
      expect(serverSnap.value).toBe('Bera');
    });
  });
});
