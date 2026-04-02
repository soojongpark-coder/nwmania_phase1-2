import { Router } from 'express';
import { WalletController } from './WalletController';
import { authGuard } from '../../../../infrastructure/auth/auth-guard';

/**
 * Wallet domain router.
 *
 * Mounted at `/api/v1/wallets` by the root router.
 * Each route delegates immediately to the controller — no logic here.
 *
 * ─── Route table ──────────────────────────────────────────────────────────────
 *
 *   GET /api/v1/wallets/:walletId/balance  → WalletController.getWalletBalance
 *
 * ─── Future routes (uncomment as use cases are implemented) ──────────────────
 *
 *   POST /api/v1/wallets                          → WalletController.openWallet
 *   POST /api/v1/wallets/:walletId/credit         → WalletController.creditWallet
 *   POST /api/v1/wallets/:walletId/debit          → WalletController.debitWallet
 *   POST /api/v1/wallets/:walletId/reserve        → WalletController.reserveFunds
 *   POST /api/v1/wallets/:walletId/freeze         → WalletController.freezeWallet
 *   POST /api/v1/wallets/:walletId/unfreeze       → WalletController.unfreezeWallet
 *   GET  /api/v1/wallets/:walletId/ledger         → WalletController.getLedger
 *   GET  /api/v1/wallets/:walletId/reservations   → WalletController.getReservations
 */
export function createWalletRouter(controller: WalletController): Router {
  const router = Router();

  router.get('/:walletId/balance', authGuard, (req, res, next) =>
    controller.getWalletBalance(req, res, next),
  );

  // ─── Placeholder routes (not yet implemented) ────────────────────────────
  // router.post('/',                        (req, res, next) => controller.openWallet(req, res, next));
  // router.post('/:walletId/credit',        (req, res, next) => controller.creditWallet(req, res, next));
  // router.post('/:walletId/debit',         (req, res, next) => controller.debitWallet(req, res, next));
  // router.post('/:walletId/reserve',       (req, res, next) => controller.reserveFunds(req, res, next));
  // router.post('/:walletId/freeze',        (req, res, next) => controller.freezeWallet(req, res, next));
  // router.post('/:walletId/unfreeze',      (req, res, next) => controller.unfreezeWallet(req, res, next));
  // router.get('/:walletId/ledger',         (req, res, next) => controller.getLedger(req, res, next));
  // router.get('/:walletId/reservations',   (req, res, next) => controller.getReservations(req, res, next));

  return router;
}
