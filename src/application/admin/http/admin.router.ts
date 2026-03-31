import { Router }          from 'express';
import { AdminController } from './AdminController';

/**
 * createAdminRouter — factory that mounts all admin read endpoints.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   GET /trades/:tradeId
 *     → AdminController.getTradeDetail
 *     → Returns AdminTradeDetailDto with reconstructed state history.
 *
 *   GET /payments/:paymentRequestId
 *     → AdminController.getPaymentDetail
 *     → Returns AdminPaymentDetailDto with full transaction history.
 *
 *   GET /wallets/users/:userId?currency=<code>
 *     → AdminController.getWalletDetail
 *     → Returns AdminWalletDetailDto with balance, ledger, and reservations.
 *
 *   GET /reservations/:referenceId
 *     → AdminController.getReservationDetail
 *     → Returns AdminReservationDetailDto — all wallet reservations for this
 *       referenceId across all wallets (cross-wallet scan).
 *
 * ─── Mounting ─────────────────────────────────────────────────────────────────
 *
 *   Mount at /api/v1/admin in the root router:
 *
 *     router.use('/api/v1/admin', createAdminRouter(adminController));
 *
 * ─── Access control ───────────────────────────────────────────────────────────
 *
 *   Phase 1: open (no auth middleware). Intended for internal / operator use.
 *   Phase 2: add an adminAuthMiddleware() call before mounting these routes.
 */
export function createAdminRouter(controller: AdminController): Router {
  const router = Router();

  // GET /api/v1/admin/trades/:tradeId
  router.get(
    '/trades/:tradeId',
    (req, res, next) => controller.getTradeDetail(req, res, next),
  );

  // GET /api/v1/admin/payments/:paymentRequestId
  router.get(
    '/payments/:paymentRequestId',
    (req, res, next) => controller.getPaymentDetail(req, res, next),
  );

  // GET /api/v1/admin/wallets/users/:userId?currency=KRW
  router.get(
    '/wallets/users/:userId',
    (req, res, next) => controller.getWalletDetail(req, res, next),
  );

  // GET /api/v1/admin/reservations/:referenceId
  router.get(
    '/reservations/:referenceId',
    (req, res, next) => controller.getReservationDetail(req, res, next),
  );

  return router;
}
