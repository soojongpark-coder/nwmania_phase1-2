import { Router } from 'express';
import { BuyRequestController } from './BuyRequestController';

/**
 * Buy-request router.
 *
 * Mounted at `/api/v1/buy-requests` by the root router.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   POST /api/v1/buy-requests
 *     → BuyRequestController.initiateBuyRequest
 *     → Creates a Trade (IN_PAYMENT) + PaymentRequest (PENDING) atomically
 *       with idempotency protection.
 */
export function createBuyRequestRouter(controller: BuyRequestController): Router {
  const router = Router();

  router.post('/', (req, res, next) =>
    controller.initiateBuyRequest(req, res, next),
  );

  return router;
}
