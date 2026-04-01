import { ValueObject }              from '../../../../shared/domain/base/ValueObject';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { AttributeValueType }       from '../enums/AttributeValueType.enum';
import { ProductAttributeKey }      from './ProductAttributeKey.vo';

// ─── Snapshot (persistence / event payload) ─────────────────────────────────

/** Flat, serialisable representation of a ProductAttribute. */
export interface ProductAttributeSnapshot {
  readonly key:   string;
  readonly type:  AttributeValueType;
  readonly value: string | number | boolean | readonly string[];
}

// ─── Internal props ─────────────────────────────────────────────────────────

interface ProductAttributeProps {
  readonly key:   ProductAttributeKey;
  readonly type:  AttributeValueType;
  readonly value: string | number | boolean | readonly string[];
}

// ─── Constants ──────────────────────────────────────────────────────────────

const STRING_MAX_LENGTH      = 500;
const STRING_LIST_MAX_ITEMS  = 20;
const STRING_LIST_ITEM_MAX   = 200;

// ─── Value Object ───────────────────────────────────────────────────────────

/**
 * ProductAttribute — a single typed attribute attached to a listing.
 *
 * Represents a key-value pair where the value type is explicitly declared
 * and validated at construction time. The discriminated union approach
 * (type + value) makes serialisation trivial and future type additions safe.
 *
 * Construction uses per-type static factories for compile-time type safety:
 *
 * @example
 * ProductAttribute.string('server_name', 'Bera');
 * ProductAttribute.number('level', 80);
 * ProductAttribute.boolean('is_tradeable', true);
 * ProductAttribute.stringList('equipped_items', ['Fafnir Sword', 'Tyrant Cape']);
 */
export class ProductAttribute extends ValueObject<ProductAttributeProps> {

  // ─── Typed factories ────────────────────────────────────────────────────

  /** Create a STRING attribute. Value must be non-empty, max 500 chars. */
  static string(key: string, value: string): ProductAttribute {
    const trimmed = value?.trim() ?? '';
    if (trimmed.length === 0) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `String attribute "${key}" must not be empty.`,
      );
    }
    if (trimmed.length > STRING_MAX_LENGTH) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `String attribute "${key}" must not exceed ${STRING_MAX_LENGTH} characters — got ${trimmed.length}.`,
      );
    }
    return new ProductAttribute({
      key:   ProductAttributeKey.from(key),
      type:  AttributeValueType.STRING,
      value: trimmed,
    });
  }

  /** Create a NUMBER attribute. Value must be finite. */
  static number(key: string, value: number): ProductAttribute {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `Number attribute "${key}" must be a finite number — got ${value}.`,
      );
    }
    return new ProductAttribute({
      key:   ProductAttributeKey.from(key),
      type:  AttributeValueType.NUMBER,
      value,
    });
  }

  /** Create a BOOLEAN attribute. Value must be an actual boolean. */
  static boolean(key: string, value: boolean): ProductAttribute {
    if (typeof value !== 'boolean') {
      throw new DomainInvariantException(
        'ProductAttribute',
        `Boolean attribute "${key}" must be true or false — got ${typeof value}.`,
      );
    }
    return new ProductAttribute({
      key:   ProductAttributeKey.from(key),
      type:  AttributeValueType.BOOLEAN,
      value,
    });
  }

  /** Create a STRING_LIST attribute. Non-empty array, max 20 items, each max 200 chars. */
  static stringList(key: string, value: string[]): ProductAttribute {
    if (!Array.isArray(value) || value.length === 0) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `String list attribute "${key}" must be a non-empty array.`,
      );
    }
    if (value.length > STRING_LIST_MAX_ITEMS) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `String list attribute "${key}" must not exceed ${STRING_LIST_MAX_ITEMS} elements — got ${value.length}.`,
      );
    }
    const trimmed: string[] = [];
    for (let i = 0; i < value.length; i++) {
      const item = value[i]?.trim() ?? '';
      if (item.length === 0) {
        throw new DomainInvariantException(
          'ProductAttribute',
          `String list attribute "${key}" element at index ${i} must not be empty.`,
        );
      }
      if (item.length > STRING_LIST_ITEM_MAX) {
        throw new DomainInvariantException(
          'ProductAttribute',
          `String list attribute "${key}" element at index ${i} must not exceed ${STRING_LIST_ITEM_MAX} characters — got ${item.length}.`,
        );
      }
      trimmed.push(item);
    }
    // Deep-freeze the array since ValueObject base only does shallow freeze.
    const frozen = Object.freeze(trimmed);
    return new ProductAttribute({
      key:   ProductAttributeKey.from(key),
      type:  AttributeValueType.STRING_LIST,
      value: frozen,
    });
  }

  /**
   * Reconstitute from a persistence snapshot.
   * Routes to the correct typed factory for validation.
   */
  static fromSnapshot(snapshot: ProductAttributeSnapshot): ProductAttribute {
    switch (snapshot.type) {
      case AttributeValueType.STRING:
        return ProductAttribute.string(snapshot.key, snapshot.value as string);
      case AttributeValueType.NUMBER:
        return ProductAttribute.number(snapshot.key, snapshot.value as number);
      case AttributeValueType.BOOLEAN:
        return ProductAttribute.boolean(snapshot.key, snapshot.value as boolean);
      case AttributeValueType.STRING_LIST:
        return ProductAttribute.stringList(snapshot.key, [...(snapshot.value as readonly string[])]);
      default:
        throw new DomainInvariantException(
          'ProductAttribute',
          `Unknown attribute type "${(snapshot as { type: string }).type}" for key "${snapshot.key}".`,
        );
    }
  }

  // ─── Accessors ──────────────────────────────────────────────────────────

  /** The attribute key as a raw string. */
  get key(): string {
    return this.props.key.value;
  }

  /** The attribute key as a ProductAttributeKey value object. */
  get attributeKey(): ProductAttributeKey {
    return this.props.key;
  }

  /** The declared value type. */
  get type(): AttributeValueType {
    return this.props.type;
  }

  /** The raw value (use typed accessors for type-safe access). */
  get rawValue(): string | number | boolean | readonly string[] {
    return this.props.value;
  }

  // ─── Typed accessors (throw on type mismatch) ──────────────────────────

  get stringValue(): string {
    this.assertType(AttributeValueType.STRING);
    return this.props.value as string;
  }

  get numberValue(): number {
    this.assertType(AttributeValueType.NUMBER);
    return this.props.value as number;
  }

  get booleanValue(): boolean {
    this.assertType(AttributeValueType.BOOLEAN);
    return this.props.value as boolean;
  }

  get stringListValue(): readonly string[] {
    this.assertType(AttributeValueType.STRING_LIST);
    return this.props.value as readonly string[];
  }

  // ─── Serialisation ────────────────────────────────────────────────────

  /** Produce a flat, serialisable snapshot for persistence or event payloads. */
  toSnapshot(): ProductAttributeSnapshot {
    return {
      key:   this.props.key.value,
      type:  this.props.type,
      value: this.props.type === AttributeValueType.STRING_LIST
        ? [...(this.props.value as readonly string[])]
        : this.props.value,
    };
  }

  // ─── Private helpers ──────────────────────────────────────────────────

  private assertType(expected: AttributeValueType): void {
    if (this.props.type !== expected) {
      throw new DomainInvariantException(
        'ProductAttribute',
        `Cannot read ${expected} value from a ${this.props.type} attribute "${this.key}".`,
      );
    }
  }
}
