import { Dispute, DisputeSnapshot } from '../../domain/entities/Dispute.entity';
import { DisputeId }               from '../../domain/value-objects/DisputeId.vo';
import { DisputeState }            from '../../domain/enums/DisputeState.enum';
import { TERMINAL_DISPUTE_STATES } from '../../domain/enums/DisputeState.enum';
import { IDisputeRepository }      from '../../domain/repository/IDisputeRepository';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

/**
 * In-memory implementation of IDisputeRepository.
 *
 * Test double only — not for production use.
 * Follows the same patterns as InMemoryTradeRepository.
 */
export class InMemoryDisputeRepository implements IDisputeRepository {
  readonly _store = new Map<string, DisputeSnapshot>();

  async findById(id: DisputeId): Promise<Dispute | undefined> {
    const snapshot = this._store.get(id.value);
    if (!snapshot) return undefined;
    return Dispute.reconstitute(this._clone(snapshot));
  }

  async findByTradeId(tradeId: string): Promise<Dispute[]> {
    return this._query((s) => s.tradeId === tradeId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async findByRaisedByUserId(userId: string): Promise<Dispute[]> {
    return this._query((s) => s.raisedByUserId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async findByState(state: DisputeState, limit?: number): Promise<Dispute[]> {
    const results = this._query((s) => s.state === state)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return limit !== undefined ? results.slice(0, limit) : results;
  }

  async existsById(id: DisputeId): Promise<boolean> {
    return this._store.has(id.value);
  }

  async existsActiveForTrade(tradeId: string): Promise<boolean> {
    for (const snapshot of this._store.values()) {
      if (snapshot.tradeId === tradeId && !TERMINAL_DISPUTE_STATES.has(snapshot.state)) {
        return true;
      }
    }
    return false;
  }

  async save(dispute: Dispute): Promise<void> {
    const snapshot = dispute.toSnapshot();
    const existing = this._store.get(snapshot.id);

    if (!existing) {
      this._store.set(snapshot.id, this._clone({ ...snapshot, version: 1 }));
      return;
    }

    if (existing.version !== snapshot.version) {
      throw new ConcurrencyConflictException('Dispute', snapshot.id);
    }

    this._store.set(
      snapshot.id,
      this._clone({ ...snapshot, version: existing.version + 1 }),
    );
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  get size(): number { return this._store.size; }

  clear(): void { this._store.clear(); }

  // ─── Private ───────────────────────────────────────────────────────────────

  private _query(predicate: (s: DisputeSnapshot) => boolean): Dispute[] {
    return Array.from(this._store.values())
      .filter(predicate)
      .map((s) => Dispute.reconstitute(this._clone(s)));
  }

  private _clone(s: DisputeSnapshot): DisputeSnapshot {
    return {
      ...s,
      timeline:  s.timeline.map((e) => ({ ...e, createdAt: new Date(e.createdAt.getTime()) })),
      resolution: s.resolution
        ? { ...s.resolution, resolvedAt: new Date(s.resolution.resolvedAt.getTime()) }
        : null,
      createdAt: new Date(s.createdAt.getTime()),
      updatedAt: new Date(s.updatedAt.getTime()),
    };
  }
}
