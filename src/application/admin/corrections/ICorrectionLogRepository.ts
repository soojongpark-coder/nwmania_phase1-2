import { AdminCorrectionResult } from './IAdminCorrectionAction';

/**
 * ICorrectionLogRepository — append-only audit log for all correction actions.
 *
 * Every correction attempt (success, failure, rejection) is recorded here
 * for compliance and operator debugging. No updates or deletes.
 */
export interface ICorrectionLogRepository {
  /** Append a correction result to the log. */
  save(result: AdminCorrectionResult): Promise<void>;

  /** Retrieve all corrections for a target entity. Ordered by executedAt DESC. */
  findByTargetId(targetId: string): Promise<AdminCorrectionResult[]>;

  /** Retrieve all corrections initiated by an admin. Ordered by executedAt DESC. */
  findByAdminId(adminId: string, limit?: number): Promise<AdminCorrectionResult[]>;

  /** Retrieve a single correction by its ID. */
  findById(correctionId: string): Promise<AdminCorrectionResult | undefined>;
}
