import { ILogger }                     from '../../infrastructure/logging/Logger';
import { TradeState,
         TERMINAL_TRADE_STATES }        from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus,
         TERMINAL_PAYMENT_STATUSES }    from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { RiskDecisionType }             from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { IPilotMonitoringQueryPort }    from './ports/IPilotMonitoringQueryPort';
import {
  TradeCountByStateReport,
  TradeStateCountRow,
  PaymentOutcomeReport,
  WalletMismatchReport,
  RiskBlockReport,
  RiskBlockEntry,
  PilotMonitoringSnapshot,
} from './dtos/PilotMonitoringDtos';

// ─── Options ──────────────────────────────────────────────────────────────────

/**
 * PilotMonitoringOptions — tuneable parameters for the monitoring service.
 */
export interface PilotMonitoringOptions {
  /**
   * Maximum number of recent BLOCK decisions to include in `RiskBlockReport.recentBlocks`.
   *
   * Keep this small — the list is for quick incident triage, not full audit
   * retrieval. For deeper investigation use the admin risk log endpoint.
   *
   * @default 20
   */
  readonly recentBlocksLimit?: number;
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * PilotMonitoringReadService — read-only pilot health snapshot for the new
 * platform migration.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Provides a structured, operator-readable view of the four key dimensions
 *   monitored during the migration pilot:
 *
 *     1. Trade count by state       — state machine health and bottlenecks
 *     2. Payment success/fail count — PSP integration health
 *     3. Wallet mismatch detection  — balance integrity (Phase 1: placeholder)
 *     4. Risk block count           — risk engine behaviour and block rate
 *
 *   All methods are read-only. No aggregates are created or mutated. No events
 *   are dispatched. The service is safe to call at any frequency from an
 *   internal health-check endpoint.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * // Wire in the DI container:
 * const monitoringService = new PilotMonitoringReadService(
 *   new InMemoryPilotMonitoringQueryAdapter(tradeRepo, paymentRepo, riskLogRepo),
 *   logger,
 *   { recentBlocksLimit: 10 },
 * );
 *
 * // Full snapshot (all four dimensions, concurrent):
 * const snapshot = await monitoringService.getSnapshot();
 *
 * // Individual reports:
 * const tradeReport   = await monitoringService.getTradeCountByState();
 * const paymentReport = await monitoringService.getPaymentOutcomes();
 * const walletReport  = await monitoringService.getWalletMismatches();
 * const riskReport    = await monitoringService.getRiskBlockReport();
 *
 * ─── Structured output ────────────────────────────────────────────────────────
 *
 *   Every report includes a `snapshotAt` timestamp. Logs produced by this
 *   service use the 'pilot-monitoring' label for easy log filtering.
 *
 * ─── No shared mutable state ──────────────────────────────────────────────────
 *
 *   The service stores only the query port, logger, and options — all provided
 *   at construction time and never mutated. Every call to a report method
 *   produces a fresh read from the query port. The instance is safe to share
 *   across concurrent requests.
 */
export class PilotMonitoringReadService {
  private readonly _recentBlocksLimit: number;

  constructor(
    private readonly _query:   IPilotMonitoringQueryPort,
    private readonly _logger:  ILogger,
    private readonly _options: PilotMonitoringOptions = {},
  ) {
    this._recentBlocksLimit = _options.recentBlocksLimit ?? 20;
  }

  // ─── Composite snapshot ────────────────────────────────────────────────────

  /**
   * Produce a full monitoring snapshot with all four dimensions.
   *
   * All four sub-reports are fetched concurrently via `Promise.all`.
   * If any sub-report throws, the entire snapshot fails (no partial results).
   *
   * Phase 2: migrate to `Promise.allSettled` and return degraded-mode DTOs
   * when individual data sources are unavailable.
   */
  async getSnapshot(): Promise<PilotMonitoringSnapshot> {
    const [tradesByState, paymentOutcomes, walletMismatches, riskBlocks] =
      await Promise.all([
        this.getTradeCountByState(),
        this.getPaymentOutcomes(),
        this.getWalletMismatches(),
        this.getRiskBlockReport(),
      ]);

    const snapshot: PilotMonitoringSnapshot = {
      generatedAt:    new Date().toISOString(),
      tradesByState,
      paymentOutcomes,
      walletMismatches,
      riskBlocks,
    };

    this._logger.debug('pilot-monitoring: snapshot generated', {
      generatedAt:        snapshot.generatedAt,
      totalTrades:        tradesByState.totalTrades,
      paymentTotal:       paymentOutcomes.totalCount,
      riskTotalDecisions: riskBlocks.totalDecisions,
      blockRate:          riskBlocks.blockRate,
    });

    return snapshot;
  }

  // ─── Trade count by state ──────────────────────────────────────────────────

  /**
   * Return trade counts broken down by every `TradeState` value.
   *
   * All 10 states are always present in the result — states with zero trades
   * are included with `count: 0` so the complete state machine is visible in
   * a single object. `rows` is sorted by `count` descending so the busiest
   * states appear first.
   */
  async getTradeCountByState(): Promise<TradeCountByStateReport> {
    const snapshotAt = new Date().toISOString();
    const stateCounts = await this._query.countTradesByAllStates();

    // Build a lookup map; the port may omit zero-count states.
    const countByState = new Map<string, number>(
      stateCounts.map(sc => [sc.state as string, sc.count]),
    );

    // Build one row per TradeState value, defaulting absent states to 0.
    const rows: TradeStateCountRow[] = Object.values(TradeState).map(state => ({
      state,
      count:      countByState.get(state) ?? 0,
      isTerminal: TERMINAL_TRADE_STATES.has(state),
    }));

    // Sort busiest states first for quick visual triage.
    rows.sort((a, b) => b.count - a.count);

    const totalTrades   = rows.reduce((sum, r) => sum + r.count, 0);
    const terminalCount = rows
      .filter(r => r.isTerminal)
      .reduce((sum, r) => sum + r.count, 0);

    const report: TradeCountByStateReport = {
      snapshotAt,
      totalTrades,
      terminalCount,
      activeCount: totalTrades - terminalCount,
      rows,
      byState: Object.fromEntries(rows.map(r => [r.state, r.count])),
    };

    this._logger.debug('pilot-monitoring: trade count by state', {
      snapshotAt,
      totalTrades,
      terminalCount,
      activeCount: report.activeCount,
    });

    return report;
  }

  // ─── Payment outcome counts ────────────────────────────────────────────────

  /**
   * Return payment request counts grouped by status with a derived success rate.
   *
   * `successRate` measures the fraction of terminal payments that succeeded:
   *   (SUCCEEDED / (SUCCEEDED + CANCELLED)) × 100
   * Returns `null` when no terminal payments exist.
   */
  async getPaymentOutcomes(): Promise<PaymentOutcomeReport> {
    const snapshotAt     = new Date().toISOString();
    const statusCounts   = await this._query.countPaymentsByAllStatuses();

    const countByStatus  = new Map<string, number>(
      statusCounts.map(sc => [sc.status as string, sc.count]),
    );

    const get = (status: PaymentStatus): number =>
      countByStatus.get(status) ?? 0;

    const successCount    = get(PaymentStatus.SUCCEEDED);
    const failCount       = get(PaymentStatus.FAILED);
    const pendingCount    = get(PaymentStatus.PENDING);
    const processingCount = get(PaymentStatus.PROCESSING);
    const cancelledCount  = get(PaymentStatus.CANCELLED);
    const totalCount      = successCount + failCount + pendingCount +
                            processingCount + cancelledCount;

    const terminalCount  = successCount + cancelledCount;
    const successRate    = terminalCount > 0
      ? (successCount / terminalCount) * 100
      : null;

    const report: PaymentOutcomeReport = {
      snapshotAt,
      successCount,
      failCount,
      pendingCount,
      processingCount,
      cancelledCount,
      totalCount,
      successRate,
    };

    this._logger.debug('pilot-monitoring: payment outcomes', {
      snapshotAt,
      totalCount,
      successCount,
      failCount,
      successRate,
    });

    return report;
  }

  // ─── Wallet mismatch detection ─────────────────────────────────────────────

  /**
   * Return the wallet mismatch detection report.
   *
   * Phase 1: always returns a placeholder with `isPlaceholder: true` and
   * zero detected issues. No data is read from the wallet repository.
   *
   * Phase 2 will implement:
   *   1. Balance integrity:       available + reserved === total
   *   2. Reservation consistency: Σ active reservation amounts === reserved
   *   3. Ledger reconciliation:   Σ ledger entries === closing balance
   *   4. Cross-domain reference:  every reservation has a live trade counterpart
   */
  async getWalletMismatches(): Promise<WalletMismatchReport> {
    const snapshotAt = new Date().toISOString();

    // Phase 1: placeholder — no wallet queries performed.
    const report: WalletMismatchReport = {
      snapshotAt,
      isPlaceholder: true,
      note:
        'Phase 1 placeholder. Phase 2 will check: ' +
        '(1) available + reserved = total per wallet; ' +
        '(2) active reservation amounts sum to reserved balance; ' +
        '(3) ledger entry sum matches closing balance; ' +
        '(4) every reservation references a live trade.',
      detectedCount: 0,
      entries:       [],
    };

    this._logger.debug('pilot-monitoring: wallet mismatches (placeholder)', { snapshotAt });

    return report;
  }

  // ─── Risk block count ──────────────────────────────────────────────────────

  /**
   * Return risk decision aggregate counts and recent BLOCK entries.
   *
   * `blockRate` = (blockCount / totalDecisions) × 100, `null` if no decisions.
   * `recentBlocks` contains at most `recentBlocksLimit` entries, newest first.
   */
  async getRiskBlockReport(): Promise<RiskBlockReport> {
    const snapshotAt  = new Date().toISOString();
    const decisions   = await this._query.findAllRiskDecisions();

    let blockCount = 0;
    let flagCount  = 0;
    let allowCount = 0;

    for (const d of decisions) {
      if (d.type === RiskDecisionType.BLOCK)      blockCount++;
      else if (d.type === RiskDecisionType.FLAG)  flagCount++;
      else                                        allowCount++;
    }

    const totalDecisions = blockCount + flagCount + allowCount;
    const blockRate      = totalDecisions > 0
      ? (blockCount / totalDecisions) * 100
      : null;

    // Filter to BLOCK decisions only, sort newest first, apply limit.
    const recentBlocks: RiskBlockEntry[] = decisions
      .filter(d => d.type === RiskDecisionType.BLOCK)
      .sort((a, b) => b.decidedAt.getTime() - a.decidedAt.getTime())
      .slice(0, this._recentBlocksLimit)
      .map(d => ({
        decisionId: d.decisionId,
        buyerId:    d.buyerId,
        sellerId:   d.sellerId,
        tradeId:    d.tradeId,
        trigger:    d.trigger as string,
        reason:     d.reason,
        decidedAt:  d.decidedAt.toISOString(),
      }));

    const report: RiskBlockReport = {
      snapshotAt,
      blockCount,
      flagCount,
      allowCount,
      totalDecisions,
      blockRate,
      recentBlocks,
    };

    this._logger.debug('pilot-monitoring: risk block report', {
      snapshotAt,
      blockCount,
      flagCount,
      allowCount,
      blockRate,
    });

    return report;
  }
}
