import { IRiskLogRepository } from '../../domain/repository/IRiskLogRepository';
import { RiskDecision } from '../../domain/model/RiskDecision';

/**
 * InMemoryRiskLogRepository — append-only in-memory store for risk decisions.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 implementation for:
 *     - Local development (no DB required)
 *     - Unit and integration tests (each test creates its own instance so
 *       state never leaks between test cases)
 *
 *   NOT a production implementation. Never register in the production DI container.
 *
 * ─── Storage model ────────────────────────────────────────────────────────────
 *
 *   Stores plain RiskDecision objects. Because RiskDecision is an immutable
 *   interface (no mutable methods), shallow copies are sufficient. Timestamps
 *   are Date objects — tests should not mutate them.
 *
 * ─── Ordering ─────────────────────────────────────────────────────────────────
 *
 *   Insertion order is preserved. findByTradeId() returns results in insertion
 *   order, which matches `decidedAt` ascending for single-threaded tests.
 *
 * ─── Thread safety ────────────────────────────────────────────────────────────
 *
 *   Node.js is single-threaded so no locking is needed. Concurrent async
 *   operations interleave at await boundaries, but the store itself (a Map)
 *   is only mutated inside synchronous code.
 */
export class InMemoryRiskLogRepository implements IRiskLogRepository {
  /** Primary store: decisionId → RiskDecision. */
  private readonly _store = new Map<string, RiskDecision>();

  /** Secondary index: tradeId → decisionId[]. */
  private readonly _byTradeId = new Map<string, string[]>();

  async save(decision: RiskDecision): Promise<void> {
    this._store.set(decision.decisionId, decision);

    if (decision.tradeId) {
      const existing = this._byTradeId.get(decision.tradeId) ?? [];
      existing.push(decision.decisionId);
      this._byTradeId.set(decision.tradeId, existing);
    }
  }

  async findByTradeId(tradeId: string): Promise<RiskDecision[]> {
    const ids = this._byTradeId.get(tradeId) ?? [];
    return ids
      .map((id) => this._store.get(id))
      .filter((d): d is RiskDecision => d !== undefined);
  }

  async findById(decisionId: string): Promise<RiskDecision | undefined> {
    return this._store.get(decisionId);
  }

  /** Total number of decisions stored. Useful in tests. */
  get size(): number {
    return this._store.size;
  }

  /** All stored decisions in insertion order. Useful in tests. */
  get all(): RiskDecision[] {
    return Array.from(this._store.values());
  }
}
