/**
 * Base class for all Entities.
 *
 * Entities have an identity (id) that distinguishes them from other entities
 * even when their properties are identical.
 *
 * The generic `TId` allows typed IDs (e.g. TradeId, WalletId) rather than raw strings.
 */
export abstract class Entity<TId> {
  protected readonly _id: TId;

  /** Optimistic concurrency version — incremented on every successful save. */
  protected _version: number;

  protected constructor(id: TId, version = 0) {
    this._id = id;
    this._version = version;
  }

  get id(): TId {
    return this._id;
  }

  get version(): number {
    return this._version;
  }

  /**
   * Identity equality — two entities are equal when their IDs are equal,
   * regardless of other properties.
   */
  equals(other: Entity<TId>): boolean {
    if (other === null || other === undefined) return false;
    if (other === this) return true;
    if (other.constructor !== this.constructor) return false;
    return String(this._id) === String(other._id);
  }
}
