import { CompleteTradeUseCase } from './CompleteTradeUseCase';
import { TradeCompletionOrchestrationService } from '../services/TradeCompletionOrchestrationService';
import { TradeCompletionApplicationEvent } from '../events/TradeCompletionApplicationEvent';
import { CompleteTradeRequestDto } from '../dtos/CompleteTradeRequest.dto';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { WalletAccount } from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money } from '../../domains/wallet/domain/value-objects/Money.vo';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import {
  TradeNotInEscrowException,
  TradeCompletionWalletSettlementFailedException,
} from '../exceptions/CompleteTradeExceptions';
import { NotFoundException } from '../../shared/domain/exceptions/ApplicationException';

// ─── Test context helpers ─────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-test',
      correlationId: 'corr-test',
      method:        'POST',
      path:          '/api/v1/trades/complete',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Seed helpers ─────────────────────────────────────────────────────────────

/** Create and persist a trade that is already in IN_ESCROW state. */
async function seedTradeInEscrow(
  tradeRepo: InMemoryTradeRepository,
): Promise<Trade> {
  const trade = Trade.create({
    buyerId:       'buyer-001',
    sellerId:      'seller-001',
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed-corr',
  });
  trade.initiatePayment('seed-corr');
  trade.enterEscrow('seed-corr');
  await tradeRepo.save(trade);
  return trade;
}

/**
 * Open a funded wallet, reserve `amount`, persist, and return
 * the walletId + reservationId for use in the completion request.
 */
async function seedWalletWithReservation(
  walletRepo:   InMemoryWalletRepository,
  reserveUseCase: ReserveWalletAmountUseCase,
  tradeId:      string,
  amount        = 50_000,
  currency      = 'KRW',
): Promise<{ walletId: string; reservationId: string }> {
  const wallet = WalletAccount.open({
    userId:        'buyer-001',
    currency,
    correlationId: 'seed-corr',
  });
  wallet.credit(
    Money.of(amount, currency),
    { referenceId: 'seed-deposit', referenceType: 'deposit' },
    'seed-corr',
  );
  await walletRepo.save(wallet);

  const reserveResult = await reserveUseCase.execute({
    walletId:      wallet.id.value,
    amount,
    currency,
    referenceId:   tradeId,
    referenceType: 'trade',
    correlationId: 'seed-corr',
  });

  if (reserveResult.isFailure) {
    throw new Error(`Test setup failed: could not reserve — ${reserveResult.error.message}`);
  }

  return {
    walletId:      wallet.id.value,
    reservationId: reserveResult.value.reservationId,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('CompleteTradeUseCase', () => {
  let tradeRepo:      InMemoryTradeRepository;
  let walletRepo:     InMemoryWalletRepository;
  let commitUseCase:  CommitReservedWalletAmountUseCase;
  let reserveUseCase: ReserveWalletAmountUseCase;
  let orchestration:  TradeCompletionOrchestrationService;
  let useCase:        CompleteTradeUseCase;

  beforeEach(() => {
    tradeRepo      = new InMemoryTradeRepository();
    walletRepo     = new InMemoryWalletRepository();
    commitUseCase  = new CommitReservedWalletAmountUseCase(walletRepo);
    reserveUseCase = new ReserveWalletAmountUseCase(walletRepo);
    orchestration  = new TradeCompletionOrchestrationService(tradeRepo, commitUseCase);
    useCase        = new CompleteTradeUseCase(orchestration);
  });

  // ─── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('returns a success Result with trade, settlement, and pendingEvents', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      expect(result.isSuccess).toBe(true);
    });

    it('moves the trade to COMPLETED state', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      expect(result.value.trade.state).toBe(TradeState.COMPLETED);
    });

    it('persists COMPLETED state — reloaded trade reflects the transition', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded?.state).toBe(TradeState.COMPLETED);
    });

    it('response contains correct trade identifiers', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const { trade: dto } = result.value;
      expect(dto.tradeId).toBe(trade.id.value);
      expect(dto.buyerId).toBe('buyer-001');
      expect(dto.sellerId).toBe('seller-001');
      expect(dto.completedAt).toBeInstanceOf(Date);
    });

    it('response contains settlement details with correct amounts', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 50_000, 'KRW',
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const { settlement } = result.value;
      expect(settlement.walletId).toBe(walletId);
      expect(settlement.reservationId).toBe(reservationId);
      expect(settlement.settledAmount).toBe(50_000);
      expect(settlement.currency).toBe('KRW');
      expect(settlement.settledAt).toBeTruthy();
    });

    it('wallet reserved balance is reduced after settlement', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 50_000, 'KRW',
      );

      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const wallet = await walletRepo.findById({ value: walletId } as any);
      expect(wallet!.balance.reserved.amount).toBe(0);
    });

    it('wallet available balance is unchanged by settlement', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 50_000, 'KRW',
      );

      const walletBefore = await walletRepo.findById({ value: walletId } as any);
      const availableBefore = walletBefore!.balance.available.amount;

      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const settlement = (await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      ));

      // available balance was captured in settlement response
      expect(
        (await withContext(async () => {
          const r = await useCase.execute({ tradeId: trade.id.value, reservationId, walletId });
          return r;
        })).isFailure,
      ).toBe(true); // double-call after completion fails — that's tested below.

      // Verify available balance after the first (successful) call
      const walletAfter = await walletRepo.findById({ value: walletId } as any);
      expect(walletAfter!.balance.available.amount).toBe(availableBefore);
    });
  });

  // ─── pendingEvents ──────────────────────────────────────────────────────────

  describe('pendingEvents', () => {
    it('returns at least two events on success', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      expect(result.value.pendingEvents.length).toBeGreaterThanOrEqual(2);
    });

    it('includes TradeCompleted domain event (type = "trade.trade.completed")', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const tradeCompleted = result.value.pendingEvents.find(
        (e) => e.eventType === 'trade.trade.completed',
      );
      expect(tradeCompleted).toBeDefined();
      expect(tradeCompleted!.aggregateId).toBe(trade.id.value);
    });

    it('includes TradeCompletionApplicationEvent as the last event', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const events = result.value.pendingEvents;
      const appEvent = events[events.length - 1];
      expect(appEvent).toBeInstanceOf(TradeCompletionApplicationEvent);
      expect(appEvent.eventType).toBe('application.trade.completion');
    });

    it('TradeCompletionApplicationEvent carries correct payload', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value, 75_000, 'KRW',
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const events = result.value.pendingEvents;
      const appEvent = events[events.length - 1] as TradeCompletionApplicationEvent;

      expect(appEvent.buyerId).toBe('buyer-001');
      expect(appEvent.sellerId).toBe('seller-001');
      expect(appEvent.walletId).toBe(walletId);
      expect(appEvent.reservationId).toBe(reservationId);
      expect(appEvent.settledAmount).toBe(75_000);
      expect(appEvent.currency).toBe('KRW');
      expect(appEvent.completedAt).toBeInstanceOf(Date);
    });

    it('all events carry the correlationId from the request context', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      for (const event of result.value.pendingEvents) {
        expect(event.correlationId).toBe('corr-test');
      }
    });
  });

  // ─── Guard: trade not found ──────────────────────────────────────────────────

  describe('trade not found', () => {
    it('returns NotFoundException when tradeId does not exist', async () => {
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, '00000000-0000-4000-a000-000000000001',
      );

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       '00000000-0000-4000-a000-000000000001',
          reservationId,
          walletId,
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(NotFoundException);
      expect(result.error.message).toContain('Trade');
    });
  });

  // ─── Guard: trade not in IN_ESCROW ──────────────────────────────────────────

  describe('trade state guard', () => {
    it('returns TradeNotInEscrowException when trade is IN_PAYMENT', async () => {
      const trade = Trade.create({
        buyerId:       'buyer-001',
        sellerId:      'seller-001',
        type:          TradeType.ITEM_FOR_CASH,
        correlationId: 'seed',
      });
      trade.initiatePayment('seed');
      await tradeRepo.save(trade);

      const request: CompleteTradeRequestDto = {
        tradeId:       trade.id.value,
        reservationId: '00000000-0000-4000-a000-000000000099',
        walletId:      '00000000-0000-4000-a000-000000000099',
      };

      const result = await withContext(() => useCase.execute(request));

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeNotInEscrowException);
      expect(result.error.message).toContain('IN_PAYMENT');
    });

    it('returns TradeNotInEscrowException when trade is PENDING', async () => {
      const trade = Trade.create({
        buyerId:       'buyer-001',
        sellerId:      'seller-001',
        type:          TradeType.ITEM_FOR_CASH,
        correlationId: 'seed',
      });
      await tradeRepo.save(trade);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeNotInEscrowException);
      expect(result.error.message).toContain('PENDING');
    });

    it('returns TradeNotInEscrowException when trade is already COMPLETED (terminal)', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // Complete once successfully
      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      // Attempt to complete again — trade is now COMPLETED
      const { walletId: walletId2, reservationId: reservationId2 } =
        await seedWalletWithReservation(walletRepo, reserveUseCase, trade.id.value + '-x');

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: reservationId2,
          walletId:      walletId2,
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeNotInEscrowException);
      expect(result.error.message).toContain('COMPLETED');
    });

    it('TradeNotInEscrowException has httpStatus 409', async () => {
      const trade = Trade.create({
        buyerId: 'b', sellerId: 's', type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      await tradeRepo.save(trade);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect((result.error as TradeNotInEscrowException).httpStatus).toBe(409);
      expect((result.error as TradeNotInEscrowException).code).toBe('TRADE_NOT_IN_ESCROW');
    });
  });

  // ─── Guard: wallet settlement failure ────────────────────────────────────────

  describe('wallet settlement failure', () => {
    it('returns TradeCompletionWalletSettlementFailedException when walletId does not exist', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionWalletSettlementFailedException);
    });

    it('returns TradeCompletionWalletSettlementFailedException when reservation does not exist', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const wallet = WalletAccount.open({ userId: 'buyer-001', currency: 'KRW', correlationId: 'seed' });
      wallet.credit(Money.of(50_000, 'KRW'), { referenceId: 'dep', referenceType: 'deposit' }, 'seed');
      await walletRepo.save(wallet);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      wallet.id.value,
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionWalletSettlementFailedException);
      expect((result.error as TradeCompletionWalletSettlementFailedException).reason).toContain(
        'WalletReservation',
      );
    });

    it('trade remains IN_ESCROW after wallet settlement failure', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      '00000000-0000-4000-a000-000000000099',
        }),
      );

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded?.state).toBe(TradeState.IN_ESCROW);
    });

    it('returns the underlying reason in the exception', async () => {
      const trade = await seedTradeInEscrow(tradeRepo);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
          walletId:      '00000000-0000-4000-a000-000000000099',
        }),
      );

      const err = result.error as TradeCompletionWalletSettlementFailedException;
      expect(err.reason).toBeTruthy();
      expect(err.httpStatus).toBe(422);
      expect(err.code).toBe('WALLET_SETTLEMENT_FAILED');
    });

    it('returns failure when reservation is already settled (double-complete attempt)', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // First completion succeeds — reservation is now SETTLED
      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      // Seed a second trade in IN_ESCROW using the SAME reservation (already settled)
      const trade2  = await seedTradeInEscrow(tradeRepo);
      const result = await withContext(() =>
        useCase.execute({ tradeId: trade2.id.value, reservationId, walletId }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCompletionWalletSettlementFailedException);
    });
  });

  // ─── Response shape ──────────────────────────────────────────────────────────

  describe('response shape', () => {
    it('settlement.settledAt is an ISO 8601 string', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const { settledAt } = result.value.settlement;
      expect(() => new Date(settledAt)).not.toThrow();
      expect(new Date(settledAt).toISOString()).toBe(settledAt);
    });

    it('trade.state is TradeState.COMPLETED', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      expect(result.value.trade.state).toBe(TradeState.COMPLETED);
    });

    it('pendingEvents are immutable facts with unique eventIds', async () => {
      const trade  = await seedTradeInEscrow(tradeRepo);
      const { walletId, reservationId } = await seedWalletWithReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reservationId, walletId }),
      );

      const ids = result.value.pendingEvents.map((e) => e.eventId);
      const uniqueIds = new Set(ids);
      expect(uniqueIds.size).toBe(ids.length);
    });
  });
});
