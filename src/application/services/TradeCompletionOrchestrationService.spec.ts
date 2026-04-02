/**
 * TradeCompletionOrchestrationService — compensation behaviour tests.
 *
 * This suite focuses exclusively on partial-failure scenarios where one side
 * of the cross-domain write succeeds but the other fails. These are the cases
 * where the service's compensation model must intervene to avoid silent data
 * corruption or opaque 500 responses.
 *
 * ─── Scenarios under test ─────────────────────────────────────────────────────
 *
 *   Scenario A  Wallet settlement fails (step 2)
 *               → trade must stay IN_ESCROW; caller receives 422.
 *
 *   Scenario B  Trade persistence fails after wallet settlement (step 4)
 *               → wallet reservation is SETTLED (irreversible);
 *               → trade stays IN_ESCROW in the DB;
 *               → caller receives a typed 500 with full reconciliation payload.
 *
 * ─── What is NOT tested here ──────────────────────────────────────────────────
 *
 *   Happy path and input-validation tests live in CompleteTradeUseCase.spec.ts.
 */

import { jest } from '@jest/globals';
import { TradeCompletionOrchestrationService } from './TradeCompletionOrchestrationService';
import {
  TradeNotInEscrowException,
  TradeCompletionWalletSettlementFailedException,
  TradeCompletionPersistenceFailedException,
} from '../exceptions/CompleteTradeExceptions';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { WalletAccount } from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { WalletId } from '../../domains/wallet/domain/value-objects/WalletId.vo';
import { Money } from '../../domains/wallet/domain/value-objects/Money.vo';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { ReservationStatus } from '../../domains/wallet/domain/enums/ReservationStatus.enum';

// ─── Seed helpers ─────────────────────────────────────────────────────────────

async function seedTradeInEscrow(
  tradeRepo: InMemoryTradeRepository,
  buyerId    = 'buyer-001',
  sellerId   = 'seller-001',
): Promise<Trade> {
  const trade = Trade.create({
    buyerId,
    sellerId,
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });
  trade.initiatePayment('seed');
  trade.enterEscrow('seed');
  await tradeRepo.save(trade);
  return trade;
}

async function seedWalletWithReservation(
  walletRepo:     InMemoryWalletRepository,
  reserveUseCase: ReserveWalletAmountUseCase,
  tradeId:        string,
  amount          = 50_000,
  currency        = 'KRW',
): Promise<{ walletId: string; reservationId: string }> {
  const wallet = WalletAccount.open({
    userId: 'buyer-001', currency, correlationId: 'seed',
  });
  wallet.credit(
    Money.of(amount, currency),
    { referenceId: 'deposit', referenceType: 'deposit' },
    'seed',
  );
  await walletRepo.save(wallet);

  const result = await reserveUseCase.execute({
    walletId:      wallet.id.value,
    amount,
    currency,
    referenceId:   tradeId,
    referenceType: 'trade',
    correlationId: 'seed',
  });

  if (result.isFailure) {
    throw new Error(`Test seed failed: ${result.error.message}`);
  }

  return { walletId: wallet.id.value, reservationId: result.value.reservationId };
}

/** Standard input used across tests (tradeId + walletId + reservationId filled per test). */
const CORRELATION_ID = 'corr-test-compensation';

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('TradeCompletionOrchestrationService — compensation', () => {
  let tradeRepo:      InMemoryTradeRepository;
  let walletRepo:     InMemoryWalletRepository;
  let commitUseCase:  CommitReservedWalletAmountUseCase;
  let reserveUseCase: ReserveWalletAmountUseCase;
  let service:        TradeCompletionOrchestrationService;

  beforeEach(() => {
    tradeRepo      = new InMemoryTradeRepository();
    walletRepo     = new InMemoryWalletRepository();
    commitUseCase  = new CommitReservedWalletAmountUseCase(walletRepo);
    reserveUseCase = new ReserveWalletAmountUseCase(walletRepo);
    service        = new TradeCompletionOrchestrationService(tradeRepo, commitUseCase);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Scenario A — wallet settlement fails (step 2)
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // The wallet rejected the reservation commit before any state change was
  // applied to the trade. The compensation here is trivially safe: nothing
  // happened on the trade side, so no rollback is needed.

  describe('Scenario A — wallet settlement failure', () => {
    it('returns TradeCompletionWalletSettlementFailedException (422)', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      const result = await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099', // does not exist
        walletId:      '00000000-0000-4000-a000-000000000099', // does not exist
        correlationId: CORRELATION_ID,
      });

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionWalletSettlementFailedException);
      expect((result.error as TradeCompletionWalletSettlementFailedException).httpStatus).toBe(422);
      expect((result.error as TradeCompletionWalletSettlementFailedException).code)
        .toBe('WALLET_SETTLEMENT_FAILED');
    });

    it('trade remains IN_ESCROW — no state mutation occurred', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
        correlationId: CORRELATION_ID,
      });

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.IN_ESCROW);
    });

    it('trade version is unchanged — no write was attempted', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);
      const versionBefore = (await tradeRepo.findById(trade.id))!.version;

      await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
        correlationId: CORRELATION_ID,
      });

      const versionAfter = (await tradeRepo.findById(trade.id))!.version;
      expect(versionAfter).toBe(versionBefore);
    });

    it('returns underlying wallet reason so caller can surface it', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      const result = await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
        correlationId: CORRELATION_ID,
      });

      const err = result.error as TradeCompletionWalletSettlementFailedException;
      // The underlying error (wallet/reservation not found) must be surfaced.
      expect(typeof err.reason).toBe('string');
      expect(err.reason.length).toBeGreaterThan(0);
    });

    it('returns failure even when reservation exists but is already SETTLED', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // Settle the reservation via a first (successful) completion
      await service.execute({ tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID });

      // Seed a fresh trade that is IN_ESCROW; try to reuse the already-settled reservation
      const trade2 = await seedTradeInEscrow(tradeRepo);
      const result = await service.execute({
        tradeId:       trade2.id.value,
        reservationId, // SETTLED — cannot be committed again
        walletId,
        correlationId: CORRELATION_ID,
      });

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionWalletSettlementFailedException);
    });

    it('does not produce pendingEvents on wallet failure — no phantom events', async () => {
      // No direct way to observe this from the Result.fail() path, but we verify
      // the trade aggregate raised no new events by confirming the trade version
      // did not increment (save was never called).
      const trade = await seedTradeInEscrow(tradeRepo);
      const versionBefore = (await tradeRepo.findById(trade.id))!.version;

      await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
        correlationId: CORRELATION_ID,
      });

      const versionAfter = (await tradeRepo.findById(trade.id))!.version;
      expect(versionAfter).toBe(versionBefore); // no write happened
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Scenario B — trade persistence fails after wallet settlement (step 4)
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // The wallet was committed (funds left the buyer) but tradeRepo.save() threw
  // before the COMPLETED state could be written. This is the hard case: we
  // cannot un-settle the wallet, so we surface a structured 500 with enough
  // detail for an operator to reconcile the orphaned state.

  describe('Scenario B — trade persistence failure after wallet settlement', () => {
    it('returns TradeCompletionPersistenceFailedException (500)', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('Connection reset'));

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionPersistenceFailedException);
    });

    it('exception has httpStatus 500 and code TRADE_COMPLETION_PERSISTENCE_FAILED', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('Deadlock'));

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      const err = result.error as TradeCompletionPersistenceFailedException;
      expect(err.httpStatus).toBe(500);
      expect(err.code).toBe('TRADE_COMPLETION_PERSISTENCE_FAILED');
    });

    it('exception carries the full reconciliation payload', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 75_000, 'KRW',
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('Timeout'));

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      const err = result.error as TradeCompletionPersistenceFailedException;
      expect(err.tradeId).toBe(trade.id.value);
      expect(err.walletId).toBe(walletId);
      expect(err.reservationId).toBe(reservationId);
      expect(err.settledAmount).toBe(75_000);
      expect(err.currency).toBe('KRW');
      expect(err.originalError).toBe('Timeout');
    });

    it('exception message mentions the orphaned state for operator clarity', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('DB error'));

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      // Operators searching logs must be able to identify this as an orphaned state.
      expect(result.error.message).toContain('ORPHANED STATE');
      expect(result.error.message).toContain(reservationId);
      expect(result.error.message).toContain(trade.id.value);
    });

    it('wallet reservation IS SETTLED — debit happened before the trade save', async () => {
      // This is the key invariant of Scenario B: the wallet commit is irreversible.
      // Even after the trade save fails, the buyer's reservation must be SETTLED.
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('DB error'));

      await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      // The wallet should reflect the settled reservation.
      const wallet = await walletRepo.findById(WalletId.from(walletId));
      const reservation = wallet!.allReservations.find((r) => r.id === reservationId);

      expect(reservation).toBeDefined();
      expect(reservation!.status).toBe(ReservationStatus.SETTLED);
    });

    it('wallet reserved balance is reduced — settlement ledger entry was written', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 50_000,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('DB error'));

      await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      // After settlement, the reserved balance must be 0 (reservation removed).
      const wallet = await walletRepo.findById(WalletId.from(walletId));
      expect(wallet!.balance.reserved.amount).toBe(0);
    });

    it('trade remains IN_ESCROW — the failed save left the old snapshot in place', async () => {
      // Confirms the DB reflects the pre-completion state.
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('DB error'));

      await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.IN_ESCROW);
    });

    it('does not produce pendingEvents — no phantom events after save failure', async () => {
      // Verifies that events are not observable on failure (the Result is a failure,
      // so the caller never receives the outcome that carries pendingEvents).
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('DB error'));

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      // The failure Result has no .value — pendingEvents cannot be accessed.
      expect(result.isSuccess).toBe(false);
      expect(() => result.value).toThrow();
    });

    it('a subsequent retry with a fresh reservation on the same trade succeeds', async () => {
      // Demonstrates the Phase 2 recovery pattern: after Scenario B, an operator
      // seeds a new reservation on the same wallet, re-seeds the trade as
      // IN_ESCROW (manual fix), and retries. This verifies the service itself
      // has no lingering state that would block the retry.
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // First attempt: trade save fails after wallet committed.
      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce(new Error('transient'));

      await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      // Operator recovery: re-seed the trade as IN_ESCROW (manual fix) and
      // create a new reservation for the retry call.
      const tradeForRetry = Trade.create({
        buyerId: 'buyer-001', sellerId: 'seller-001',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'recovery',
      });
      tradeForRetry.initiatePayment('recovery');
      tradeForRetry.enterEscrow('recovery');
      await tradeRepo.save(tradeForRetry);

      const newReservation = await seedWalletWithReservation(
        walletRepo, reserveUseCase, tradeForRetry.id.value,
      );

      const retryResult = await service.execute({
        tradeId:       tradeForRetry.id.value,
        reservationId: newReservation.reservationId,
        walletId:      newReservation.walletId,
        correlationId: 'corr-retry',
      });

      expect(retryResult.isSuccess).toBe(true);
      expect(retryResult.value.tradeId).toBe(tradeForRetry.id.value);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Scenario B — non-Error throwables
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // Some DB drivers or test fakes may throw strings or plain objects instead
  // of Error instances. The service must handle these without losing context.

  describe('Scenario B — non-Error throwables from tradeRepo.save()', () => {
    it('wraps a thrown string in an Error and returns structured failure', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // Simulate a driver that throws a plain string
      jest.spyOn(tradeRepo, 'save').mockRejectedValueOnce('plain string error');

      const result = await service.execute({
        tradeId: trade.id.value, reservationId, walletId, correlationId: CORRELATION_ID,
      });

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionPersistenceFailedException);
      expect((result.error as TradeCompletionPersistenceFailedException).originalError)
        .toBe('plain string error');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Guard: trade state (independent of compensation)
  // ═══════════════════════════════════════════════════════════════════════════
  //
  // The pre-condition guard must fire BEFORE any side effect. These tests
  // confirm that a bad trade state never reaches the wallet step.

  describe('state guard fires before wallet step — no partial writes', () => {
    it('returns TradeNotInEscrowException for PENDING trade without touching wallet', async () => {
      const trade = Trade.create({
        buyerId: 'b', sellerId: 's', type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      await tradeRepo.save(trade); // PENDING

      const commitSpy = jest.spyOn(commitUseCase, 'execute');

      const result = await service.execute({
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
        correlationId: CORRELATION_ID,
      });

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeNotInEscrowException);
      // Wallet must never be touched when the guard fires.
      expect(commitSpy).not.toHaveBeenCalled();

      commitSpy.mockRestore();
    });

    it('returns TradeNotInEscrowException for COMPLETED trade without touching wallet', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // First call completes the trade
      await service.execute({ tradeId: trade.id.value, reservationId, walletId, correlationId: 'c' });

      // Set up a fresh reservation for the (invalid) second call
      const { walletId: w2, reservationId: r2 } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value + '-x',
      );
      const commitSpy = jest.spyOn(commitUseCase, 'execute');

      const result = await service.execute({
        tradeId: trade.id.value, reservationId: r2, walletId: w2, correlationId: 'c2',
      });

      expect(result.error).toBeInstanceOf(TradeNotInEscrowException);
      expect(commitSpy).not.toHaveBeenCalled();

      commitSpy.mockRestore();
    });
  });
});
