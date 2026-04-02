import { DisputeResolutionAuditEntry } from '../dtos/DisputeFinancialOutcome';

/**
 * IDisputeResolutionAuditRepository — append-only store for dispute
 * resolution audit entries.
 *
 * Every resolution attempt (accepted or rejected) is logged here.
 * No updates or deletes.
 */
export interface IDisputeResolutionAuditRepository {
  save(entry: DisputeResolutionAuditEntry): Promise<void>;
  findByDisputeId(disputeId: string): Promise<DisputeResolutionAuditEntry[]>;
  findByResolvedBy(resolvedBy: string): Promise<DisputeResolutionAuditEntry[]>;
}
