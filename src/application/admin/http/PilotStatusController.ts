import { Request, Response, NextFunction } from 'express';
import { ApiResponse }                     from '../../../shared/http/ApiResponse';
import { PlatformConsistencyDashboardService } from '../../../infrastructure/diagnostics/PlatformConsistencyDashboardService';
import { PlatformStabilityDiagnosticsService } from '../../../infrastructure/diagnostics/PlatformStabilityDiagnosticsService';
import { PilotDashboardService }           from '../../../query/pilot-dashboard/PilotDashboardService';
import { evaluateGoNoGo, StaticCheckInputs } from '../../../query/pilot-dashboard/PilotGoNoGoScoreboard';

/**
 * PilotStatusController — operator-facing endpoint that returns a
 * comprehensive pilot health report.
 *
 * ─── Endpoints ────────────────────────────────────────────────────────────────
 *
 *   GET /api/v1/admin/pilot/status
 *     → Full consistency dashboard + stability diagnostics
 *     → Protected by authGuard + roleGuard(ADMIN)
 *
 *   GET /api/v1/admin/pilot/consistency
 *     → Trade-payment-wallet consistency report only
 *
 *   GET /api/v1/admin/pilot/health
 *     → Platform stability diagnostics only
 */
export class PilotStatusController {
  constructor(
    private readonly _consistencyDashboard: PlatformConsistencyDashboardService,
    private readonly _stabilityDiagnostics: PlatformStabilityDiagnosticsService,
    private readonly _pilotDashboard?:      PilotDashboardService,
  ) {}

  /**
   * GET /api/v1/admin/pilot/status
   *
   * Returns a combined report: consistency dashboard + stability diagnostics.
   * This is the primary operator endpoint for assessing pilot health.
   */
  async getFullStatus(
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const [consistency, stability] = await Promise.all([
        this._consistencyDashboard.generateReport(),
        this._stabilityDiagnostics.runAll(),
      ]);

      const isHealthy = consistency.isHealthy && stability.isHealthy;

      res.status(200).json(ApiResponse.ok({
        isHealthy,
        consistency,
        stability,
        summary: {
          consistencyCritical: consistency.criticalCount,
          consistencyWarning:  consistency.warningCount,
          stabilityCritical:   stability.summary.critical,
          stabilityWarning:    stability.summary.warning,
          inconsistentTrades:  consistency.inconsistentTrades,
          duplicateSettlements: consistency.duplicateSettlements.length,
          danglingReservations: consistency.danglingReservations.count,
        },
        checkedAt: new Date().toISOString(),
      }));
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/admin/pilot/consistency
   *
   * Returns the trade-payment-wallet consistency report.
   */
  async getConsistency(
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const report = await this._consistencyDashboard.generateReport();
      res.status(200).json(ApiResponse.ok(report));
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/admin/pilot/health
   *
   * Returns the platform stability diagnostics report.
   */
  async getHealth(
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      const report = await this._stabilityDiagnostics.runAll();
      res.status(200).json(ApiResponse.ok(report));
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/admin/pilot/dashboard
   *
   * Returns the purpose-built dashboard read model with all 6 metric blocks.
   */
  async getDashboard(
    _req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      if (!this._pilotDashboard) {
        res.status(503).json(ApiResponse.error('SERVICE_UNAVAILABLE', 'Dashboard service not configured.'));
        return;
      }
      const dashboard = await this._pilotDashboard.generate();
      res.status(200).json(ApiResponse.ok(dashboard));
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/v1/admin/pilot/go-no-go
   *
   * Evaluates the go/no-go scoreboard from live dashboard data +
   * static deployment checks (passed as query params).
   */
  async getGoNoGo(
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> {
    try {
      if (!this._pilotDashboard) {
        res.status(503).json(ApiResponse.error('SERVICE_UNAVAILABLE', 'Dashboard service not configured.'));
        return;
      }

      // Static checks from query params (defaults to false = not ready).
      const q = req.query;
      const statics: StaticCheckInputs = {
        hasRealDatabase:      q.hasRealDatabase === 'true',
        hasAuthMigrated:      q.hasAuthMigrated === 'true',
        hasTlsTermination:    q.hasTlsTermination === 'true',
        hasProductionSecret:  q.hasProductionSecret === 'true',
        hasSmtpConfigured:    q.hasSmtpConfigured === 'true',
        esmBuildOrTsx:        q.esmBuildOrTsx === 'true',
        listingRoutesMounted: q.listingRoutesMounted === 'true',
        disputeRoutesMounted: q.disputeRoutesMounted === 'true',
      };

      const dashboard = await this._pilotDashboard.generate();
      const scoreboard = evaluateGoNoGo(statics, dashboard);

      res.status(200).json(ApiResponse.ok(scoreboard));
    } catch (err) {
      next(err);
    }
  }
}
