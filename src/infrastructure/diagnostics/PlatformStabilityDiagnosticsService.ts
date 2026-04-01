import { ILogger }           from '../logging/Logger';
import { NULL_LOGGER }       from '../logging/NullLogger';
import {
  IDiagnosticCheck,
  DiagnosticFinding,
  DiagnosticsReport,
}                            from './DiagnosticModels';

/**
 * PlatformStabilityDiagnosticsService — runs all registered diagnostic
 * checks and produces a single report.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Designed for scheduled health checks (e.g. every 5 minutes) and
 *   on-demand admin diagnostics. Identifies operational issues that
 *   require attention before they become user-visible problems.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   - Purely read-only — no mutations in any domain.
 *   - Each check runs independently; a failing check does not abort others.
 *   - Check failures are captured as CRITICAL findings, not thrown.
 *   - Results are structured for JSON logging, admin dashboards, and alerts.
 *
 * ─── Adding checks ───────────────────────────────────────────────────────────
 *
 *   1. Implement IDiagnosticCheck.
 *   2. Register it in the constructor's checks array.
 *   3. No changes to this service or the report model needed.
 *
 * @example
 * const service = new PlatformStabilityDiagnosticsService([
 *   new DanglingReservationsCheck(reservationRepo),
 *   new TradePaymentConsistencyCheck(tradeRepo, paymentRepo),
 *   new UnresolvedDisputeSlaCheck(disputeRepo),
 *   new StaleTradesCheck(tradeRepo),
 *   new StuckListingsCheck(listingRepo),
 * ]);
 *
 * const report = await service.runAll();
 * if (!report.isHealthy) { alert(report); }
 */
export class PlatformStabilityDiagnosticsService {
  private readonly _checks: readonly IDiagnosticCheck[];
  private readonly _logger: ILogger;

  constructor(
    checks: readonly IDiagnosticCheck[],
    logger: ILogger = NULL_LOGGER,
  ) {
    this._checks = checks;
    this._logger = logger;
  }

  /** List registered check IDs (for admin dashboards). */
  get registeredChecks(): readonly { checkId: string; domain: string }[] {
    return this._checks.map((c) => ({ checkId: c.checkId, domain: c.domain }));
  }

  /**
   * Run all diagnostic checks and produce a report.
   *
   * Each check runs independently. A check that throws produces a
   * CRITICAL finding with the error message — it does not abort the run.
   */
  async runAll(): Promise<DiagnosticsReport> {
    const start    = Date.now();
    const findings: DiagnosticFinding[] = [];

    this._logger.info?.('Diagnostics: starting health check', {
      checkCount: this._checks.length,
    });

    for (const check of this._checks) {
      try {
        const finding = await check.run();
        findings.push(finding);
      } catch (err) {
        findings.push({
          checkId:         check.checkId,
          domain:          check.domain,
          severity:        'CRITICAL',
          description:     `Check "${check.checkId}" threw an error: ${err instanceof Error ? err.message : String(err)}`,
          affectedCount:   0,
          sampleEntityIds: [],
          recommendation:  'Investigate why this diagnostic check is failing. The check infrastructure may be broken.',
        });
      }
    }

    const durationMs = Date.now() - start;

    let healthy = 0, info = 0, warning = 0, critical = 0;
    for (const f of findings) {
      switch (f.severity) {
        case 'HEALTHY':  healthy++;  break;
        case 'INFO':     info++;     break;
        case 'WARNING':  warning++;  break;
        case 'CRITICAL': critical++; break;
      }
    }

    const report: DiagnosticsReport = {
      findings,
      isHealthy: critical === 0 && warning === 0,
      summary: {
        healthy, info, warning, critical,
        total: findings.length,
      },
      durationMs,
      checkedAt: new Date().toISOString(),
    };

    this._logger.info?.('Diagnostics: health check completed', {
      isHealthy: report.isHealthy,
      healthy, info, warning, critical,
      durationMs,
    });

    return report;
  }

  /**
   * Run a single check by checkId.
   * Returns undefined if the check is not registered.
   */
  async runCheck(checkId: string): Promise<DiagnosticFinding | undefined> {
    const check = this._checks.find((c) => c.checkId === checkId);
    if (!check) return undefined;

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
}
