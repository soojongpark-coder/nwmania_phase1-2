import { IDiagnosticCheck, DiagnosticFinding } from '../DiagnosticModels';
import { IWalletReservationRepository }        from '../../../domains/wallet/domain/repository/IWalletReservationRepository';

/**
 * Detects active wallet reservations that have passed their expiry
 * but have not been released or expired by the background job.
 */
export class DanglingReservationsCheck implements IDiagnosticCheck {
  readonly checkId = 'DANGLING_RESERVATIONS';
  readonly domain  = 'wallet';

  constructor(
    private readonly _reservationRepo: IWalletReservationRepository,
    private readonly _asOf:            Date = new Date(),
  ) {}

  async run(): Promise<DiagnosticFinding> {
    const expired = await this._reservationRepo.findExpiredActive(this._asOf);

    if (expired.length === 0) {
      return {
        checkId: this.checkId, domain: this.domain,
        severity: 'HEALTHY',
        description: 'No dangling wallet reservations found.',
        affectedCount: 0, sampleEntityIds: [],
        recommendation: 'No action needed.',
      };
    }

    return {
      checkId: this.checkId, domain: this.domain,
      severity: expired.length > 10 ? 'CRITICAL' : 'WARNING',
      description: `${expired.length} active reservation(s) have passed their expiry without being released.`,
      affectedCount: expired.length,
      sampleEntityIds: expired.slice(0, 10).map((r) => r.id),
      recommendation: 'Run the wallet reservation expiry job or investigate why it has not processed these reservations.',
    };
  }
}
