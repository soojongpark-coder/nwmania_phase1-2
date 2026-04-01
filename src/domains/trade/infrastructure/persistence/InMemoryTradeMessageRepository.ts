import { TradeMessage, TradeMessageSnapshot } from '../../domain/entities/TradeMessage.entity';
import { ITradeMessageRepository }            from '../../domain/repository/ITradeMessageRepository';

/**
 * In-memory implementation of ITradeMessageRepository.
 *
 * Append-only — no update or delete. Follows the same pattern as
 * InMemoryTradeStateHistoryRepository.
 *
 * Test double only — not for production.
 */
export class InMemoryTradeMessageRepository implements ITradeMessageRepository {
  readonly _store: TradeMessageSnapshot[] = [];

  async append(message: TradeMessage): Promise<void> {
    const snapshot = message.toSnapshot();

    // Reject duplicate IDs (idempotency).
    if (this._store.some((s) => s.id === snapshot.id)) {
      throw new Error(`Duplicate trade message id "${snapshot.id}"`);
    }

    this._store.push(Object.freeze({
      ...snapshot,
      createdAt: new Date(snapshot.createdAt.getTime()),
    }));
  }

  async findByTradeId(tradeId: string): Promise<TradeMessage[]> {
    return this._store
      .filter((s) => s.tradeId === tradeId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((s) => TradeMessage.reconstitute(this._clone(s)));
  }

  async findDisputeEvidenceByTradeId(tradeId: string): Promise<TradeMessage[]> {
    return this._store
      .filter((s) => s.tradeId === tradeId && s.isDisputeEvidence)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((s) => TradeMessage.reconstitute(this._clone(s)));
  }

  async findById(id: string): Promise<TradeMessage | undefined> {
    const snapshot = this._store.find((s) => s.id === id);
    if (!snapshot) return undefined;
    return TradeMessage.reconstitute(this._clone(snapshot));
  }

  async countByTradeId(tradeId: string): Promise<number> {
    return this._store.filter((s) => s.tradeId === tradeId).length;
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  get size(): number { return this._store.length; }
  clear(): void { this._store.length = 0; }

  // ─── Private ───────────────────────────────────────────────────────────────

  private _clone(s: TradeMessageSnapshot): TradeMessageSnapshot {
    return { ...s, createdAt: new Date(s.createdAt.getTime()) };
  }
}
