import { Router }                  from 'express';
import { CompleteTradeController } from './CompleteTradeController';
import { authGuard }               from '../../infrastructure/auth/auth-guard';

/**
 * createCompleteTradeRouter — mounts the trade completion endpoint.
 *
 * ─── Route ────────────────────────────────────────────────────────────────────
 *
 *   POST /:tradeId/complete
 *
 *   Expected to be mounted at /api/v1/trades so the full path becomes:
 *     POST /api/v1/trades/:tradeId/complete
 *
 * ─── Why POST, not PATCH ──────────────────────────────────────────────────────
 *
 *   PATCH would imply a partial update. Completion is a non-idempotent,
 *   non-reversible domain action (a command), not a resource mutation — POST
 *   is the correct verb for RPC-style command endpoints.
 */
export function createCompleteTradeRouter(
  controller: CompleteTradeController,
): Router {
  const router = Router({ mergeParams: true });

  router.post(
    '/:tradeId/complete',
    authGuard,
    (req, res, next) => controller.completeTrade(req, res, next),
  );

  return router;
}
