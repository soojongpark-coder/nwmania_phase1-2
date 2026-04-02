import { Router }                 from 'express';
import { CancelTradeController }  from './CancelTradeController';
import { authGuard }              from '../../infrastructure/auth/auth-guard';

/**
 * createCancelTradeRouter — mounts the trade cancellation endpoint.
 *
 * ─── Route ────────────────────────────────────────────────────────────────────
 *
 *   POST /:tradeId/cancel
 *
 *   Expected to be mounted at /api/v1/trades so the full path becomes:
 *     POST /api/v1/trades/:tradeId/cancel
 *
 * ─── Why POST, not DELETE ─────────────────────────────────────────────────────
 *
 *   DELETE implies the resource is removed. Cancellation is a business state
 *   transition — the Trade record is retained as a terminal CANCELLED entity.
 *   POST is the correct verb for non-idempotent command endpoints.
 */
export function createCancelTradeRouter(
  controller: CancelTradeController,
): Router {
  const router = Router({ mergeParams: true });

  router.post(
    '/:tradeId/cancel',
    authGuard,
    (req, res, next) => controller.cancelTrade(req, res, next),
  );

  return router;
}
