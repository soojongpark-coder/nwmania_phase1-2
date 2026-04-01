import { RiskDecisionLog }              from '../../domain/model/RiskDecisionLog';
import { RiskDecisionType }             from '../../domain/enums/RiskDecisionType.enum';
import { IRiskDecisionLogRepository }   from '../../domain/repository/IRiskDecisionLogRepository';

/**
 * In-memory implementation of IRiskDecisionLogRepository.
 * Append-only, test double only.
 */
export class InMemoryRiskDecisionLogRepository implements IRiskDecisionLogRepository {
  readonly _store: RiskDecisionLog[] = [];

  async save(log: RiskDecisionLog): Promise<void> {
    if (this._store.some((l) => l.logId === log.logId)) {
      throw new Error(`Duplicate risk decision log id "${log.logId}"`);
    }
    this._store.push(Object.freeze({ ...log }));
  }

  async findById(logId: string): Promise<RiskDecisionLog | undefined> {
    return this._store.find((l) => l.logId === logId);
  }

  async findByTradeId(tradeId: string): Promise<RiskDecisionLog[]> {
    return this._store
      .filter((l) => l.tradeId === tradeId)
      .sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime());
  }

  async findByBuyerId(buyerId: string, limit?: number): Promise<RiskDecisionLog[]> {
    const results = this._store
      .filter((l) => l.buyerId === buyerId)
      .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());
    return limit ? results.slice(0, limit) : results;
  }

  async findBySellerId(sellerId: string, limit?: number): Promise<RiskDecisionLog[]> {
    const results = this._store
      .filter((l) => l.sellerId === sellerId)
      .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());
    return limit ? results.slice(0, limit) : results;
  }

  async findByDecision(decision: RiskDecisionType, limit?: number): Promise<RiskDecisionLog[]> {
    const results = this._store
      .filter((l) => l.decision === decision)
      .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime());
    return limit ? results.slice(0, limit) : results;
  }

  async count(): Promise<number> {
    return this._store.length;
  }

  // ─── Test helpers ──────────────────────────────────────────────────────────

  get size(): number { return this._store.length; }
  clear(): void { this._store.length = 0; }
}
