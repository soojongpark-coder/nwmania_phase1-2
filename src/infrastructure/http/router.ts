import { Router } from 'express';
import { HealthController } from '../health/HealthController';
import { AppContainer } from '../container/AppContainer';
import { createTradeRouter } from '../../domains/trade/infrastructure/http/trade.router';
import { TradeController } from '../../domains/trade/infrastructure/http/TradeController';
import { CreateTradeUseCase } from '../../domains/trade/application/use-cases/CreateTradeUseCase';
import { createWalletRouter } from '../../domains/wallet/infrastructure/http/wallet.router';
import { WalletController } from '../../domains/wallet/infrastructure/http/WalletController';
import { BuyRequestController }        from '../../application/http/BuyRequestController';
import { ProcessPaymentController }    from '../../application/http/ProcessPaymentController';
import { CompleteTradeController }     from '../../application/http/CompleteTradeController';
import { CancelTradeController }       from '../../application/http/CancelTradeController';
import { createBuyRequestRouter }      from '../../application/http/buy-request.router';
import { createPaymentProcessingRouter } from '../../application/http/payment-processing.router';
import { createCompleteTradeRouter }   from '../../application/http/complete-trade.router';
import { createCancelTradeRouter }     from '../../application/http/cancel-trade.router';
import { AdminController }             from '../../application/admin/http/AdminController';
import { PilotStatusController }       from '../../application/admin/http/PilotStatusController';
import { createAdminRouter }           from '../../application/admin/http/admin.router';
import { PlatformConsistencyDashboardService } from '../diagnostics/PlatformConsistencyDashboardService';
import { PlatformStabilityDiagnosticsService } from '../diagnostics/PlatformStabilityDiagnosticsService';
import { DanglingReservationsCheck }   from '../diagnostics/checks/DanglingReservationsCheck';
import { TradePaymentConsistencyCheck } from '../diagnostics/checks/TradePaymentConsistencyCheck';
import { StaleTradesCheck }            from '../diagnostics/checks/StaleTradesCheck';
import { PilotDashboardService }       from '../../query/pilot-dashboard/PilotDashboardService';
import { InMemoryDisputeRepository }   from '../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { IAuditEventStore }            from '../audit/IAuditEventStore';
import { ICorrectionLogRepository }    from '../../application/admin/corrections/ICorrectionLogRepository';
import { InMemoryCorrectionLogRepository } from '../../application/admin/corrections/InMemoryCorrectionLogRepository';

/**
 * Root application router.
 *
 * Accepts the fully-wired AppContainer so that every domain router can
 * consume the use cases it needs without knowing about concrete implementations.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   /health                               — liveness probe
 *   /health/ready                         — readiness probe
 *   /api/v1/trades                        — Trade domain (create, get)
 *   /api/v1/trades/:id/complete           — cross-domain: settle reservation + complete trade
 *   /api/v1/trades/:id/cancel             — cross-domain: refund + cancel trade
 *   /api/v1/wallets                       — Wallet domain
 *   /api/v1/buy-requests                  — cross-domain: create trade + payment
 *   /api/v1/payments/:id/process          — cross-domain: approve payment + escrow
 *   /api/v1/admin/trades/:tradeId         — admin: trade detail + state history
 *   /api/v1/admin/payments/:id            — admin: payment detail + transactions
 *   /api/v1/admin/wallets/users/:userId   — admin: wallet balance, ledger, reservations
 *   /api/v1/admin/reservations/:refId     — admin: cross-wallet reservation lookup
 *
 * ─── Extension ────────────────────────────────────────────────────────────────
 *
 *   Mount additional domain routers here as each feature is implemented.
 *   Each domain owns its own Router factory; this file stays thin.
 */
export function createRootRouter(
  healthController: HealthController,
  container: AppContainer,
  auditEventStore?: IAuditEventStore,
  correctionLogRepo?: ICorrectionLogRepository,
): Router {
  const router = Router();

  // ─── Health ────────────────────────────────────────────────────────────────
  router.get('/health',       (req, res) => healthController.liveness(req, res));
  router.get('/health/ready', (req, res) => healthController.readiness(req, res));

  // ─── Trade domain ──────────────────────────────────────────────────────────
  const createTradeUseCase = new CreateTradeUseCase(container.tradeRepo);
  const tradeController    = new TradeController(createTradeUseCase, container.getTradeUseCase);
  router.use('/api/v1/trades', createTradeRouter(tradeController));

  // ─── Cross-domain: Trade lifecycle actions ────────────────────────────────
  //   POST /api/v1/trades/:tradeId/complete
  //     → settle MILEAGE wallet reservation → move trade to COMPLETED
  //   POST /api/v1/trades/:tradeId/cancel
  //     → best-effort refund (MILEAGE release / PG void) → move trade to CANCELLED
  const completeTradeController = new CompleteTradeController(container.completeTradeUseCase);
  router.use('/api/v1/trades', createCompleteTradeRouter(completeTradeController));

  const cancelTradeController = new CancelTradeController(container.cancelTradeUseCase);
  router.use('/api/v1/trades', createCancelTradeRouter(cancelTradeController));

  // ─── Wallet domain ─────────────────────────────────────────────────────────
  const walletController = new WalletController(container.getWalletBalanceUseCase);
  router.use('/api/v1/wallets', createWalletRouter(walletController));

  // ─── Cross-domain: Buy Request flow ───────────────────────────────────────
  //   POST /api/v1/buy-requests
  //     → create Trade (IN_PAYMENT) + PaymentRequest (PENDING) with idempotency
  const buyRequestController = new BuyRequestController(container.initiateUseCase);
  router.use('/api/v1/buy-requests', createBuyRequestRouter(buyRequestController));

  // ─── Cross-domain: Payment Processing flow ────────────────────────────────
  //   POST /api/v1/payments/:paymentRequestId/process
  //     → reserve wallet → charge → move trade to IN_ESCROW
  const processPaymentController = new ProcessPaymentController(container.processPaymentUseCase);
  router.use('/api/v1/payments', createPaymentProcessingRouter(processPaymentController));

  // ─── Admin read endpoints ──────────────────────────────────────────────────
  //   GET /api/v1/admin/trades/:tradeId
  //   GET /api/v1/admin/payments/:paymentRequestId
  //   GET /api/v1/admin/wallets/users/:userId?currency=<code>
  //   GET /api/v1/admin/reservations/:referenceId
  const adminController = new AdminController(
    container.getAdminTradeDetailUseCase,
    container.getAdminPaymentDetailUseCase,
    container.getAdminWalletDetailUseCase,
    container.getAdminReservationDetailUseCase,
  );

  // ─── Pilot status controller ──────────────────────────────────────────────
  const consistencyDashboard = new PlatformConsistencyDashboardService(
    container.tradeRepo,
    container.paymentRepo,
    container.walletReservationRepo,
  );
  const stabilityDiagnostics = new PlatformStabilityDiagnosticsService([
    new DanglingReservationsCheck(container.walletReservationRepo),
    new TradePaymentConsistencyCheck(container.tradeRepo, container.paymentRepo),
    new StaleTradesCheck(container.tradeRepo),
  ]);
  const disputeRepo = new InMemoryDisputeRepository();
  const resolvedCorrectionLog = correctionLogRepo ?? new InMemoryCorrectionLogRepository();
  const pilotDashboardService = new PilotDashboardService(
    container.tradeRepo,
    container.paymentRepo,
    container.walletRepo,
    container.walletReservationRepo,
    disputeRepo,
    undefined,        // reconLog — set when dual-write is enabled
    undefined,        // logger
    auditEventStore,
    resolvedCorrectionLog,
  );
  const pilotStatusController = new PilotStatusController(
    consistencyDashboard,
    stabilityDiagnostics,
    pilotDashboardService,
  );

  router.use('/api/v1/admin', createAdminRouter(adminController, pilotStatusController));

  return router;
}
