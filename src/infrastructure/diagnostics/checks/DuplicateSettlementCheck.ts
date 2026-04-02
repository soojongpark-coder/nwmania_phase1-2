import { IDiagnosticCheck, DiagnosticFinding } from '../DiagnosticModels';
import { IWalletReservationRepository }        from '../../../domains/wallet/domain/repository/IWalletReservationRepository';
import { ITradeRepository }                    from '../../../domains/trade/domain/repository/ITradeRepository';
import { TradeState }                          from '../../../domains/trade/domain/enums/TradeState.enum';
import { DuplicateSettlementFinding }          from '../ConsistencyDashboardModels';

/**
 * Detects trades that have more than one SETTLED reservation —
 * indicating a double-settlement bug.
 *
 * Scans COMPLETED trades and checks if multiple reservations
 * were settled for the same trade reference.
 */
export class DuplicateSettlementCheck implements IDiagnosticCheck {
  readonly checkId = 'DUPLICATE_SETTLEMENT';
  readonly domain  = 'wallet+trade';

  /** Exposed for the dashboard service to read after run(). */
  duplicates: DuplicateSettlementFinding[] = [];

  constructor(
    private readonly _tradeRepo:       ITradeRepository,
    private readonly _reservationRepo: IWalletReservationRepository,
  ) {}

  async run(): Promise<DiagnosticFinding> {
    this.duplicates = [];
    const completedTrades = await this._tradeRepo.findByState(TradeState.COMPLETED, 200);

    for (const trade of completedTrades) {
      const reservations = await this._reservationRepo.findByReference(
        trade.id.value,
        'trade',
      );

      const settled = reservations.filter((r) => r.status === 'SETTLED');

      if (settled.length > 1) {
        this.duplicates.push({
          tradeId:          trade.id.value,
          walletId:         settled[0].walletId,
          reservationCount: reservations.length,
          settledCount:     settled.length,
          reservationIds:   settled.map((r) => r.id),
          description:      `Trade "${trade.id.value}" has ${settled.length} SETTLED reservations (expected at most 1).`,
        });
      }
    }

    if (this.duplicates.length === 0) {
      return {
        checkId: this.checkId, domain: this.domain,
        severity: 'HEALTHY',
        description: 'No duplicate settlements detected.',
        affectedCount: 0, sampleEntityIds: [],
        recommendation: 'No action needed.',
      };
    }

    return {
      checkId: this.checkId, domain: this.domain,
      severity: 'CRITICAL',
      description: `${this.duplicates.length} trade(s) have duplicate SETTLED reservations — possible double settlement.`,
      affectedCount: this.duplicates.length,
      sampleEntityIds: this.duplicates.slice(0, 10).map((d) => d.tradeId),
      recommendation: 'Investigate immediately. Check wallet ledger for duplicate RESERVATION_SETTLED entries. May require manual reconciliation.',
    };
  }
}
