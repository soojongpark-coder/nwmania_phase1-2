import { Router }                from 'express';
import { AdminController }      from './AdminController';
import { PilotStatusController } from './PilotStatusController';
import { authGuard }             from '../../../infrastructure/auth/auth-guard';
import { roleGuard }             from '../../../infrastructure/auth/role-guard';
import { UserRole }              from '../../../infrastructure/auth/UserRole.enum';

/**
 * createAdminRouter — factory that mounts all admin read endpoints.
 *
 * ─── Access control ───────────────────────────────────────────────────────────
 *
 *   All routes require:
 *     1. authGuard  — user must be authenticated (401 otherwise)
 *     2. roleGuard  — user must have an admin-level role (403 otherwise)
 *
 *   Allowed roles: ADMIN, CS_OPERATOR, FRAUD_REVIEWER, FINANCE_OPERATOR
 *
 *   Trade detail:       all admin roles
 *   Payment detail:     all admin roles
 *   Wallet detail:      ADMIN, FINANCE_OPERATOR
 *   Reservation detail: ADMIN, FINANCE_OPERATOR
 */
export function createAdminRouter(
  controller: AdminController,
  pilotStatusController?: PilotStatusController,
): Router {
  const router = Router();

  // All admin routes require authentication.
  router.use(authGuard);

  // GET /api/v1/admin/trades/:tradeId
  router.get(
    '/trades/:tradeId',
    roleGuard(UserRole.ADMIN, UserRole.CS_OPERATOR, UserRole.FRAUD_REVIEWER, UserRole.FINANCE_OPERATOR),
    (req, res, next) => controller.getTradeDetail(req, res, next),
  );

  // GET /api/v1/admin/payments/:paymentRequestId
  router.get(
    '/payments/:paymentRequestId',
    roleGuard(UserRole.ADMIN, UserRole.CS_OPERATOR, UserRole.FRAUD_REVIEWER, UserRole.FINANCE_OPERATOR),
    (req, res, next) => controller.getPaymentDetail(req, res, next),
  );

  // GET /api/v1/admin/wallets/users/:userId?currency=KRW
  router.get(
    '/wallets/users/:userId',
    roleGuard(UserRole.ADMIN, UserRole.FINANCE_OPERATOR),
    (req, res, next) => controller.getWalletDetail(req, res, next),
  );

  // GET /api/v1/admin/reservations/:referenceId
  router.get(
    '/reservations/:referenceId',
    roleGuard(UserRole.ADMIN, UserRole.FINANCE_OPERATOR),
    (req, res, next) => controller.getReservationDetail(req, res, next),
  );

  // ─── Pilot status endpoints (ADMIN only) ─────────────────────────────────
  if (pilotStatusController) {
    // GET /api/v1/admin/pilot/status — full report
    router.get(
      '/pilot/status',
      roleGuard(UserRole.ADMIN),
      (req, res, next) => pilotStatusController.getFullStatus(req, res, next),
    );

    // GET /api/v1/admin/pilot/consistency — trade-payment-wallet alignment
    router.get(
      '/pilot/consistency',
      roleGuard(UserRole.ADMIN),
      (req, res, next) => pilotStatusController.getConsistency(req, res, next),
    );

    // GET /api/v1/admin/pilot/health — stability diagnostics
    router.get(
      '/pilot/health',
      roleGuard(UserRole.ADMIN),
      (req, res, next) => pilotStatusController.getHealth(req, res, next),
    );

    // GET /api/v1/admin/pilot/dashboard — operator dashboard read model
    router.get(
      '/pilot/dashboard',
      roleGuard(UserRole.ADMIN),
      (req, res, next) => pilotStatusController.getDashboard(req, res, next),
    );

    // GET /api/v1/admin/pilot/go-no-go — launch readiness scoreboard
    router.get(
      '/pilot/go-no-go',
      roleGuard(UserRole.ADMIN),
      (req, res, next) => pilotStatusController.getGoNoGo(req, res, next),
    );
  }

  return router;
}
