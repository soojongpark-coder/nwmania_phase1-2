import { IDiagnosticCheck, DiagnosticFinding } from '../DiagnosticModels';
import { IDisputeRepository }                  from '../../../domains/dispute/domain/repository/IDisputeRepository';
import { DisputeState }                        from '../../../domains/dispute/domain/enums/DisputeState.enum';

/**
 * Detects disputes that have been in RAISED or UNDER_REVIEW state
 * beyond the configured SLA window.
 *
 * Default SLA: 48 hours for RAISED (not yet picked up),
 *              72 hours for UNDER_REVIEW (review in progress).
 */
export class UnresolvedDisputeSlaCheck implements IDiagnosticCheck {
  readonly checkId = 'UNRESOLVED_DISPUTE_SLA';
  readonly domain  = 'dispute';

  constructor(
    private readonly _disputeRepo:    IDisputeRepository,
    private readonly _raisedSlaMs:    number = 48 * 60 * 60 * 1_000,   // 48h
    private readonly _reviewSlaMs:    number = 72 * 60 * 60 * 1_000,   // 72h
    private readonly _asOf:           Date   = new Date(),
  ) {}

  async run(): Promise<DiagnosticFinding> {
    const breached: string[] = [];

    // Check RAISED disputes past SLA.
    const raised = await this._disputeRepo.findByState(DisputeState.RAISED);
    for (const d of raised) {
      if (this._asOf.getTime() - d.createdAt.getTime() > this._raisedSlaMs) {
        breached.push(d.id.value);
      }
    }

    // Check UNDER_REVIEW disputes past SLA.
    const underReview = await this._disputeRepo.findByState(DisputeState.UNDER_REVIEW);
    for (const d of underReview) {
      if (this._asOf.getTime() - d.updatedAt.getTime() > this._reviewSlaMs) {
        breached.push(d.id.value);
      }
    }

    if (breached.length === 0) {
      return {
        checkId: this.checkId, domain: this.domain,
        severity: 'HEALTHY',
        description: 'All open disputes are within SLA.',
        affectedCount: 0, sampleEntityIds: [],
        recommendation: 'No action needed.',
      };
    }

    return {
      checkId: this.checkId, domain: this.domain,
      severity: breached.length > 5 ? 'CRITICAL' : 'WARNING',
      description: `${breached.length} dispute(s) have exceeded their SLA.`,
      affectedCount: breached.length,
      sampleEntityIds: breached.slice(0, 10),
      recommendation: 'Assign reviewers to unassigned disputes. Escalate stale reviews.',
    };
  }
}
