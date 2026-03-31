import { Router } from 'express';
import { ProcessPaymentController } from './ProcessPaymentController';

/**
 * Payment-processing router.
 *
 * Mounted at `/api/v1/payments` by the root router.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   POST /api/v1/payments/:paymentRequestId/process
 *     → ProcessPaymentController.processPayment
 *     → For MILEAGE: reserves wallet → settles reservation → records success
 *                    → moves trade to IN_ESCROW.
 *     → For EXTERNAL_PG: Phase 1 stub charges synchronously → IN_ESCROW.
 */
export function createPaymentProcessingRouter(controller: ProcessPaymentController): Router {
  const router = Router();

  router.post('/:paymentRequestId/process', (req, res, next) =>
    controller.processPayment(req, res, next),
  );

  return router;
}
