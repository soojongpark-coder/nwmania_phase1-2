import { AdminCorrectionResult }  from './IAdminCorrectionAction';
import { ICorrectionLogRepository } from './ICorrectionLogRepository';

/**
 * In-memory correction log. Append-only, test double.
 */
export class InMemoryCorrectionLogRepository implements ICorrectionLogRepository {
  readonly _store: AdminCorrectionResult[] = [];

  async save(result: AdminCorrectionResult): Promise<void> {
    this._store.push(result);
  }

  async findByTargetId(targetId: string): Promise<AdminCorrectionResult[]> {
    return this._store
      .filter((r) => r.targetId === targetId)
      .sort((a, b) => b.executedAt.localeCompare(a.executedAt));
  }

  async findByAdminId(adminId: string, limit?: number): Promise<AdminCorrectionResult[]> {
    const results = this._store
      .filter((r) => r.initiatedBy === adminId)
      .sort((a, b) => b.executedAt.localeCompare(a.executedAt));
    return limit ? results.slice(0, limit) : results;
  }

  async findById(correctionId: string): Promise<AdminCorrectionResult | undefined> {
    return this._store.find((r) => r.correctionId === correctionId);
  }

  get size(): number { return this._store.length; }
  clear(): void { this._store.length = 0; }
}
