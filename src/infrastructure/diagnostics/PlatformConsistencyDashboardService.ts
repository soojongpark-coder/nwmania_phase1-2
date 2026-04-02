import { ILogger }                     from '../logging/Logger';
import { NULL_LOGGER }                 from '../logging/NullLogger';
import { DiagnosticFinding }           from './DiagnosticModels';
import {
  ConsistencyDashboardReport,
  TradeConsistencyRecord,
  DomainConsistencySummary,
}                                      from './ConsistencyDashboardModels';

import { ITradeRepository }            from '../../domains/trade/domain/repository/ITradeRepository';
import { IPaymentRequestRepository }   from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { IWalletReservationRepository } from '../../domains/wallet/domain/repository/IWalletReservationRepository';
import { TradeState }                  from '../../domains/trade/domain/enums/TradeState.enum';

import { DanglingReservationsCheck }    from './checks/DanglingReservationsCheck';
import { TradePaymentConsistencyCheck } from './checks/TradePaymentConsistencyCheck';
import { DuplicateSettlementCheck }     from './checks/DuplicateSettlementCheck';

/**
 * States where trade-payment-reservation alignment matters.
 */
const CHECKED_STATES: readonly TradeState[] = [
  TradeState.IN_ESCROW,
  TradeState.WAITING_SELLER,
  TradeState.COMPLETED,
  TradeState.CANCELLED,
  TradeState.DISPUTED,
];

/**
 * PlatformConsistencyDashboardService — generates a unified cross-domain
 * consistency report for trade → payment → wallet alignment.
 *
 * ─── What it checks ───────────────────────────────────────────────────────────
 *
 *   1. Trade-payment alignment (existing TradePaymentConsistencyCheck)
 *   2. Dangling wallet reservations (existing DanglingReservationsCheck)
 *   3. Duplicate settlements (new DuplicateSettlementCheck)
 *   4. Per-trade cross-domain correlation (trade state × payment status × reservation status)
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Read-only — no mutations.
 *   - Reuses existing diagnostic checks.
 *   - Adds cross-domain per-trade correlation as a new layer.
 *   - Suitable for scheduled runs (e.g. every 5 minutes) or on-demand admin queries.
 */
export class PlatformConsistencyDashboardService {
  constructor(
    private readonly _tradeRepo:       ITradeRepository,
    private readonly _paymentRepo:     IPaymentRequestRepository,
    private readonly _reservationRepo: IWalletReservationRepository,
    private readonly _logger:          ILogger = NULL_LOGGER,
  ) {}

  async generateReport(): Promise<ConsistencyDashboardReport> {
    const start = Date.now();

    this._logger.info?.('ConsistencyDashboard: generating report');

    // ─── 1. Run existing checks ─────────────────────────────────────────

    const tradePaymentCheck = new TradePaymentConsistencyCheck(
      this._tradeRepo, this._paymentRepo,
    );
    const danglingCheck = new DanglingReservationsCheck(this._reservationRepo);
    const duplicateCheck = new DuplicateSettlementCheck(
      this._tradeRepo, this._reservationRepo,
    );

    const [tpFinding, danglingFinding, dupFinding] = await Promise.all([
      this._safeRun(tradePaymentCheck),
      this._safeRun(danglingCheck),
      this._safeRun(duplicateCheck),
    ]);

    // ─── 2. Per-trade cross-domain correlation ──────────────────────────

    const tradeRecords: TradeConsistencyRecord[] = [];

    for (const state of CHECKED_STATES) {
      const trades = await this._tradeRepo.findByState(state, 50);

      for (const trade of trades) {
        const issues: string[] = [];
        let severity: 'HEALTHY' | 'INFO' | 'WARNING' | 'CRITICAL' = 'HEALTHY';

        // Payment lookup.
        let paymentFound = false;
        let paymentStatus: string | null = null;
        let paymentAmount: number | null = null;

        try {
          const payment = await this._paymentRepo.findByTradeId(trade.id.value);
          if (payment) {
            paymentFound  = true;
            paymentStatus = payment.status;
            paymentAmount = payment.amount;

            // Check alignment.
            if (
              (state === TradeState.IN_ESCROW || state === TradeState.COMPLETED) &&
              payment.status !== 'SUCCEEDED'
            ) {
              issues.push(`Trade is ${state} but payment is ${payment.status}`);
              severity = 'CRITICAL';
            }

            if (state === TradeState.CANCELLED && payment.status === 'SUCCEEDED') {
              issues.push('Trade is CANCELLED but payment is SUCCEEDED — refund may be missing');
              severity = severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING';
            }
          } else if (state === TradeState.IN_ESCROW || state === TradeState.COMPLETED) {
            issues.push(`Trade is ${state} but no payment record found`);
            severity = 'CRITICAL';
          }
        } catch {
          issues.push('Failed to load payment');
          severity = 'WARNING';
        }

        // Reservation lookup.
        let reservationFound = false;
        let reservationStatus: string | null = null;
        let reservationAmount: number | null = null;
        let reservationWalletId: string | null = null;

        try {
          const reservations = await this._reservationRepo.findByReference(
            trade.id.value, 'trade',
          );
          if (reservations.length > 0) {
            reservationFound  = true;
            const primary = reservations[0];
            reservationStatus   = primary.status;
            reservationAmount   = typeof primary.amount === 'number' ? primary.amount : (primary.amount as any).amount;
            reservationWalletId = primary.walletId;

            // Check alignment.
            if (state === TradeState.COMPLETED && primary.status === 'ACTIVE') {
              issues.push('Trade is COMPLETED but reservation is still ACTIVE — settlement may have failed');
              severity = 'CRITICAL';
            }

            if (state === TradeState.CANCELLED && primary.status === 'ACTIVE') {
              issues.push('Trade is CANCELLED but reservation is still ACTIVE — release may have failed');
              severity = severity === 'CRITICAL' ? 'CRITICAL' : 'WARNING';
            }
          }
        } catch {
          // Reservation lookup failure is non-blocking.
        }

        tradeRecords.push({
          tradeId:    trade.id.value,
          buyerId:    trade.buyerId,
          sellerId:   trade.sellerId,
          tradeState: state,
          payment:    { found: paymentFound, status: paymentStatus, amount: paymentAmount },
          reservation: { found: reservationFound, status: reservationStatus, amount: reservationAmount, walletId: reservationWalletId },
          issues,
          severity,
        });
      }
    }

    // ─── 3. Build domain summaries ──────────────────────────────────────

    const tradeSummary   = this._buildSummary('trade',   [tpFinding]);
    const paymentSummary = this._buildSummary('payment', [tpFinding]);
    const walletSummary  = this._buildSummary('wallet',  [danglingFinding, dupFinding]);

    // ─── 4. Aggregate stats ─────────────────────────────────────────────

    const allFindings = [tpFinding, danglingFinding, dupFinding];
    const criticalCount = allFindings.filter((f) => f.severity === 'CRITICAL').length
      + tradeRecords.filter((r) => r.severity === 'CRITICAL').length;
    const warningCount = allFindings.filter((f) => f.severity === 'WARNING').length
      + tradeRecords.filter((r) => r.severity === 'WARNING').length;
    const inconsistentTrades = tradeRecords.filter((r) => r.issues.length > 0).length;

    const report: ConsistencyDashboardReport = {
      tradeSummary,
      paymentSummary,
      walletSummary,
      tradeRecords,
      inconsistentTrades,
      duplicateSettlements: duplicateCheck.duplicates,
      danglingReservations: {
        count:     danglingFinding.affectedCount,
        sampleIds: danglingFinding.sampleEntityIds as string[],
      },
      isHealthy:     criticalCount === 0 && warningCount === 0,
      totalFindings: allFindings.length + tradeRecords.filter((r) => r.issues.length > 0).length,
      criticalCount,
      warningCount,
      durationMs:    Date.now() - start,
      checkedAt:     new Date().toISOString(),
    };

    this._logger.info?.('ConsistencyDashboard: report generated', {
      isHealthy:          report.isHealthy,
      inconsistentTrades: report.inconsistentTrades,
      criticalCount:      report.criticalCount,
      warningCount:       report.warningCount,
      durationMs:         report.durationMs,
    });

    return report;
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private async _safeRun(check: { checkId: string; domain: string; run(): Promise<DiagnosticFinding> }): Promise<DiagnosticFinding> {
    try {
      return await check.run();
    } catch (err) {
      return {
        checkId:         check.checkId,
        domain:          check.domain,
        severity:        'CRITICAL',
        description:     `Check "${check.checkId}" threw: ${err instanceof Error ? err.message : String(err)}`,
        affectedCount:   0,
        sampleEntityIds: [],
        recommendation:  'Investigate check failure.',
      };
    }
  }

  private _buildSummary(domain: string, findings: readonly DiagnosticFinding[]): DomainConsistencySummary {
    return {
      domain,
      checked:  findings.length,
      healthy:  findings.filter((f) => f.severity === 'HEALTHY').length,
      warnings: findings.filter((f) => f.severity === 'WARNING').length,
      critical: findings.filter((f) => f.severity === 'CRITICAL').length,
      findings,
    };
  }
}
