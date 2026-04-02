import { DisputeResolutionAuditEntry }      from '../dtos/DisputeFinancialOutcome';
import { IDisputeResolutionAuditRepository } from './IDisputeResolutionAuditRepository';

export class InMemoryDisputeResolutionAuditRepository implements IDisputeResolutionAuditRepository {
  readonly _store: DisputeResolutionAuditEntry[] = [];

  async save(entry: DisputeResolutionAuditEntry): Promise<void> {
    this._store.push(Object.freeze(entry));
  }

  async findByDisputeId(disputeId: string): Promise<DisputeResolutionAuditEntry[]> {
    return this._store.filter((e) => e.disputeId === disputeId);
  }

  async findByResolvedBy(resolvedBy: string): Promise<DisputeResolutionAuditEntry[]> {
    return this._store.filter((e) => e.resolvedBy === resolvedBy);
  }

  get size(): number { return this._store.length; }
  clear(): void { this._store.length = 0; }
}
