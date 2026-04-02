import { Router } from 'express';
import { TradeController } from './TradeController';
import { authGuard } from '../../../../infrastructure/auth/auth-guard';

/**
 * Trade domain router.
 *
 * Mounted at `/api/v1/trades` by the root router.
 * Each route delegates immediately to the controller — no logic here.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   POST /api/v1/trades   → TradeController.createTrade
 *
 * ─── Future routes (uncomment as use cases are implemented) ──────────────────
 *
 *   GET    /api/v1/trades/:id         → TradeController.getTradeById
 *   GET    /api/v1/trades             → TradeController.listTradesForUser
 *   POST   /api/v1/trades/:id/cancel  → TradeController.cancelTrade
 *   POST   /api/v1/trades/:id/dispute → TradeController.raiseDispute
 */
export function createTradeRouter(controller: TradeController): Router {
  const router = Router();

  router.post('/', authGuard, (req, res, next) =>
    controller.createTrade(req, res, next),
  );

  router.get('/:id', authGuard, (req, res, next) =>
    controller.getTrade(req, res, next),
  );

  // ─── Placeholder routes (not yet implemented) ────────────────────────────
  // router.get('/',    (req, res, next) => controller.listTrades(req, res, next));
  // router.post('/:id/cancel',  (req, res, next) => controller.cancelTrade(req, res, next));
  // router.post('/:id/dispute', (req, res, next) => controller.raiseDispute(req, res, next));

  return router;
}
