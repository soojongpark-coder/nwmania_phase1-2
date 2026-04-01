import { IDiagnosticCheck, DiagnosticFinding } from '../DiagnosticModels';
import { ITradeRepository }                    from '../../../domains/trade/domain/repository/ITradeRepository';
import { TradeState }                          from '../../../domains/trade/domain/enums/TradeState.enum';

/**
 * Detects trades stuck in non-terminal states beyond expected timeframes.
 *
 * Checks:
 *   - PENDING > 1 hour (should have been expired by timeout job)
 *   - IN_PAYMENT > 2 hours
 *   - DISPUTED > 7 days (should have been resolved or escalated)
 *   - SUSPENDED > 14 days
 */
export class StaleTradesCheck implements IDiagnosticCheck {
  readonly checkId = 'STALE_TRADES';
  readonly domain  = 'trade';

  private readonly _thresholds: ReadonlyMap<TradeState, number>;

  constructor(
    private readonly _tradeRepo: ITradeRepository,
    thresholds?: Partial<Record<TradeState, number>>,
    private readonly _asOf: Date = new Date(),
  ) {
    this._thresholds = new Map([
      [TradeState.PENDING,       thresholds?.PENDING       ?? 1  * 60 * 60 * 1_000],
      [TradeState.IN_PAYMENT,    thresholds?.IN_PAYMENT    ?? 2  * 60 * 60 * 1_000],
      [TradeState.DISPUTED,      thresholds?.DISPUTED      ?? 7  * 24 * 60 * 60 * 1_000],
      [TradeState.SUSPENDED,     thresholds?.SUSPENDED     ?? 14 * 24 * 60 * 60 * 1_000],
    ]);
  }

  async run(): Promise<DiagnosticFinding> {
    const stale: string[] = [];

    for (const [state, thresholdMs] of this._thresholds) {
      const trades = await this._tradeRepo.findByState(state, 50);
      for (const trade of trades) {
        if (this._asOf.getTime() - trade.updatedAt.getTime() > thresholdMs) {
          stale.push(trade.id.value);
        }
      }
    }

    if (stale.length === 0) {
      return {
        checkId: this.checkId, domain: this.domain,
        severity: 'HEALTHY',
        description: 'No stale trades detected.',
        affectedCount: 0, sampleEntityIds: [],
        recommendation: 'No action needed.',
      };
    }

    return {
      checkId: this.checkId, domain: this.domain,
      severity: stale.length > 10 ? 'CRITICAL' : 'WARNING',
      description: `${stale.length} trade(s) appear stale beyond expected timeframes.`,
      affectedCount: stale.length,
      sampleEntityIds: stale.slice(0, 10),
      recommendation: 'Check timeout jobs are running. Investigate suspended/disputed trades for operator action.',
    };
  }
}
