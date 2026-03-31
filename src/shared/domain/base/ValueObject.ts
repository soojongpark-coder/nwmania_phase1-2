/**
 * Base class for all Value Objects.
 *
 * Value objects are defined by their properties, not by identity.
 * They must be immutable — never expose setters or mutate `props` after construction.
 */
export abstract class ValueObject<T extends object> {
  protected readonly props: Readonly<T>;

  protected constructor(props: T) {
    this.props = Object.freeze({ ...props });
  }

  /**
   * Structural equality — two value objects are equal when all their
   * properties are equal.
   */
  equals(other: ValueObject<T>): boolean {
    if (other === null || other === undefined) return false;
    if (other.constructor !== this.constructor) return false;
    return JSON.stringify(this.props) === JSON.stringify(other.props);
  }
}
