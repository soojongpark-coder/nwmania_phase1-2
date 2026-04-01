import { ProductAttribute, ProductAttributeSnapshot } from '../value-objects/ProductAttribute.vo';
import {
  DuplicateAttributeKeyException,
  AttributeCollectionLimitExceededException,
}                                                      from '../exceptions/ListingExceptions';

// ─── Diff model ─────────────────────────────────────────────────────────────

/** Describes the differences between two attribute collections. */
export interface AttributeCollectionDiff {
  readonly added:   readonly ProductAttributeSnapshot[];
  readonly removed: readonly ProductAttributeSnapshot[];
  readonly updated: readonly {
    readonly key:      string;
    readonly oldValue: ProductAttributeSnapshot;
    readonly newValue: ProductAttributeSnapshot;
  }[];
}

// ─── Constants ────────────────────────────────��─────────────────────────────

/** Maximum number of attributes a single listing may carry. */
export const MAX_ATTRIBUTES = 50;

// ─── Collection ─────────────────────────────────────────────────────────────

/**
 * ProductAttributeCollection — an immutable, keyed set of product attributes.
 *
 * Every mutation method returns a **new** instance; the original is never
 * modified. This guarantees safe sharing between Listing snapshots, events,
 * and the aggregate itself.
 *
 * The collection enforces:
 *   - Key uniqueness (no two attributes may share a key)
 *   - Maximum size (MAX_ATTRIBUTES = 50)
 *
 * Game-specific schema validation (which keys are required / allowed for a
 * given game) is intentionally outside this class — it belongs in the
 * application-layer validation service (Task 18-2).
 */
export class ProductAttributeCollection {
  private readonly _map: ReadonlyMap<string, ProductAttribute>;

  // ─── Private constructor ───────────────────────────────��────────────────

  private constructor(map: ReadonlyMap<string, ProductAttribute>) {
    this._map = map;
  }

  // ─── Static factories ────────────────────────────���──────────────────────

  /** Create an empty collection. */
  static empty(): ProductAttributeCollection {
    return new ProductAttributeCollection(new Map());
  }

  /**
   * Create a collection from an array of attributes.
   * Throws DuplicateAttributeKeyException if any keys are repeated.
   */
  static from(attributes: ProductAttribute[]): ProductAttributeCollection {
    const map = new Map<string, ProductAttribute>();
    for (const attr of attributes) {
      if (map.has(attr.key)) {
        throw new DuplicateAttributeKeyException(attr.key);
      }
      map.set(attr.key, attr);
    }
    if (map.size > MAX_ATTRIBUTES) {
      throw new AttributeCollectionLimitExceededException(MAX_ATTRIBUTES);
    }
    return new ProductAttributeCollection(map);
  }

  /**
   * Reconstitute from persistence snapshots.
   * Each snapshot is validated through ProductAttribute.fromSnapshot().
   */
  static fromSnapshots(snapshots: ProductAttributeSnapshot[]): ProductAttributeCollection {
    return ProductAttributeCollection.from(
      snapshots.map((s) => ProductAttribute.fromSnapshot(s)),
    );
  }

  // ─── Query methods ──────────────────────────────────────────────────────

  /** Number of attributes in the collection. */
  get size(): number {
    return this._map.size;
  }

  /** True when the collection contains no attributes. */
  get isEmpty(): boolean {
    return this._map.size === 0;
  }

  /** Check whether a key exists in the collection. */
  has(key: string): boolean {
    return this._map.has(key);
  }

  /** Retrieve a single attribute by key, or undefined if not present. */
  get(key: string): ProductAttribute | undefined {
    return this._map.get(key);
  }

  /** Return all attributes as an array (order is by insertion). */
  getAll(): readonly ProductAttribute[] {
    return [...this._map.values()];
  }

  /** Return all keys as an array (order is by insertion). */
  keys(): readonly string[] {
    return [...this._map.keys()];
  }

  // ─── Immutable mutation methods ───────────────────────────��─────────────

  /**
   * Add or replace a single attribute.
   * Returns a **new** collection. The original is unchanged.
   * Throws if the result would exceed MAX_ATTRIBUTES.
   */
  set(attribute: ProductAttribute): ProductAttributeCollection {
    const next = new Map(this._map);
    const isNew = !next.has(attribute.key);
    if (isNew && next.size >= MAX_ATTRIBUTES) {
      throw new AttributeCollectionLimitExceededException(MAX_ATTRIBUTES);
    }
    next.set(attribute.key, attribute);
    return new ProductAttributeCollection(next);
  }

  /**
   * Remove an attribute by key.
   * Returns a **new** collection. If the key is not present, returns the
   * same instance (no allocation).
   */
  remove(key: string): ProductAttributeCollection {
    if (!this._map.has(key)) return this;
    const next = new Map(this._map);
    next.delete(key);
    return new ProductAttributeCollection(next);
  }

  /**
   * Merge another collection into this one.
   * On key conflicts, the `other` collection wins.
   * Returns a **new** collection.
   * Throws if the merged result exceeds MAX_ATTRIBUTES.
   */
  merge(other: ProductAttributeCollection): ProductAttributeCollection {
    const next = new Map(this._map);
    for (const [key, attr] of other._map) {
      next.set(key, attr);
    }
    if (next.size > MAX_ATTRIBUTES) {
      throw new AttributeCollectionLimitExceededException(MAX_ATTRIBUTES);
    }
    return new ProductAttributeCollection(next);
  }

  /** Return an empty collection. */
  clear(): ProductAttributeCollection {
    return ProductAttributeCollection.empty();
  }

  // ─── Comparison ──────────────────────────────────────────────────────��──

  /**
   * Structural equality — same keys with same values, regardless of
   * insertion order.
   */
  equals(other: ProductAttributeCollection): boolean {
    if (this._map.size !== other._map.size) return false;
    for (const [key, attr] of this._map) {
      const otherAttr = other._map.get(key);
      if (!otherAttr || !attr.equals(otherAttr)) return false;
    }
    return true;
  }

  /**
   * Compute the difference between this collection and `other`.
   * - `added`:   keys in `other` but not in `this`
   * - `removed`: keys in `this` but not in `other`
   * - `updated`: keys in both but with different values
   */
  diff(other: ProductAttributeCollection): AttributeCollectionDiff {
    const added:   ProductAttributeSnapshot[] = [];
    const removed: ProductAttributeSnapshot[] = [];
    const updated: { key: string; oldValue: ProductAttributeSnapshot; newValue: ProductAttributeSnapshot }[] = [];

    // Find removed and updated.
    for (const [key, attr] of this._map) {
      const otherAttr = other._map.get(key);
      if (!otherAttr) {
        removed.push(attr.toSnapshot());
      } else if (!attr.equals(otherAttr)) {
        updated.push({ key, oldValue: attr.toSnapshot(), newValue: otherAttr.toSnapshot() });
      }
    }

    // Find added.
    for (const [key, attr] of other._map) {
      if (!this._map.has(key)) {
        added.push(attr.toSnapshot());
      }
    }

    return { added, removed, updated };
  }

  // ─── Serialisation ──────────────────────────────────��─────────────────

  /**
   * Produce an array of snapshots, sorted by key for deterministic output.
   */
  toSnapshots(): ProductAttributeSnapshot[] {
    return [...this._map.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((attr) => attr.toSnapshot());
  }
}
