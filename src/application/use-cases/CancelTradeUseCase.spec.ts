import { jest } from '@jest/globals';
import { CancelTradeUseCase } from './CancelTradeUseCase';
import { TradeCancellationOrchestrationService } from '../services/TradeCancellationOrchestrationService';
import { TradeCancellationApplicationEvent } from '../events/TradeCancellationApplicationEvent';
import { TradeRefundDispatcher } from '../refund/TradeRefundDispatcher';
import { MileageRefundHandler } from '../refund/MileageRefundHandler';
import { ExternalPgRefundHandler } from '../refund/ExternalPgRefundHandler';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { WalletAccount } from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { WalletId } from '../../domains/wallet/domain/value-objects/WalletId.vo';
import { Money } from '../../domains/wallet/domain/value-objects/Money.vo';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { ReservationStatus } from '../../domains/wallet/domain/enums/ReservationStatus.enum';
import { RequestContext } from '../../infrastructure/context/RequestContext';
import { TradeCancellationNotAllowedException } from '../exceptions/CancelTradeExceptions';
import { NotFoundException } from '../../shared/domain/exceptions/ApplicationException';

// ─── Context helper ───────────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-cancel-test',
      correlationId: 'corr-cancel-test',
      method:        'POST',
      path:          '/api/v1/trades/cancel',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Seed helpers ─────────────────────────────────────────────────────────────

async function seedTrade(
  tradeRepo:     InMemoryTradeRepository,
  targetState:   TradeState,
  buyerId        = 'buyer-001',
  sellerId       = 'seller-001',
): Promise<Trade> {
  const trade = Trade.create({
    buyerId, sellerId,
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });

  if (targetState === TradeState.PENDING) {
    await tradeRepo.save(trade);
    return trade;
  }
  trade.initiatePayment('seed');
  if (targetState === TradeState.IN_PAYMENT) {
    await tradeRepo.save(trade);
    return trade;
  }
  trade.markPaymentFailed('seed');
  if (targetState === TradeState.PAYMENT_FAILED) {
    await tradeRepo.save(trade);
    return trade;
  }
  // Re-initiate to reach IN_ESCROW / DISPUTED
  trade.retryPayment('seed');
  trade.enterEscrow('seed');
  if (targetState === TradeState.IN_ESCROW) {
    await tradeRepo.save(trade);
    return trade;
  }
  trade.raiseDispute('buyer-001', 'Dispute reason', 'seed');
  if (targetState === TradeState.DISPUTED) {
    await tradeRepo.save(trade);
    return trade;
  }

  throw new Error(`seedTrade: unsupported targetState ${targetState}`);
}

async function seedFundedWallet(
  walletRepo: InMemoryWalletRepository,
  amount      = 50_000,
  currency    = 'KRW',
): Promise<WalletAccount> {
  const wallet = WalletAccount.open({ userId: 'buyer-001', currency, correlationId: 'seed' });
  wallet.credit(Money.of(amount, currency), { referenceId: 'deposit', referenceType: 'deposit' }, 'seed');
  await walletRepo.save(wallet);
  return wallet;
}

async function seedActiveReservation(
  walletRepo:     InMemoryWalletRepository,
  reserveUseCase: ReserveWalletAmountUseCase,
  tradeId:        string,
  amount          = 50_000,
  currency        = 'KRW',
): Promise<{ walletId: string; reservationId: string }> {
  const wallet = await seedFundedWallet(walletRepo, amount, currency);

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

async function seedMileagePayment(
  paymentRepo: InMemoryPaymentRequestRepository,
  tradeId:     string,
  amount       = 50_000,
  currency     = 'KRW',
): Promise<PaymentRequest> {
  const payment = PaymentRequest.create({
    tradeId,
    payerId:       'buyer-001',
    amount,
    currency,
    paymentMethod: PaymentMethod.MILEAGE,
    correlationId: 'seed',
  });
  await paymentRepo.save(payment);
  return payment;
}

async function seedExternalPgPayment(
  paymentRepo: InMemoryPaymentRequestRepository,
  tradeId:     string,
): Promise<PaymentRequest> {
  const payment = PaymentRequest.create({
    tradeId,
    payerId:       'buyer-001',
    amount:        50_000,
    currency:      'KRW',
    paymentMethod: PaymentMethod.EXTERNAL_PG,
    correlationId: 'seed',
  });
  await paymentRepo.save(payment);
  return payment;
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('CancelTradeUseCase', () => {
  let tradeRepo:      InMemoryTradeRepository;
  let paymentRepo:    InMemoryPaymentRequestRepository;
  let walletRepo:     InMemoryWalletRepository;
  let releaseUseCase: ReleaseReservedWalletAmountUseCase;
  let reserveUseCase: ReserveWalletAmountUseCase;
  let commitUseCase:  CommitReservedWalletAmountUseCase;
  let orchestration:  TradeCancellationOrchestrationService;
  let useCase:        CancelTradeUseCase;

  beforeEach(() => {
    tradeRepo      = new InMemoryTradeRepository();
    paymentRepo    = new InMemoryPaymentRequestRepository();
    walletRepo     = new InMemoryWalletRepository();
    releaseUseCase = new ReleaseReservedWalletAmountUseCase(walletRepo);
    reserveUseCase = new ReserveWalletAmountUseCase(walletRepo);
    commitUseCase  = new CommitReservedWalletAmountUseCase(walletRepo);

    const refundDispatcher = new TradeRefundDispatcher();
    refundDispatcher.register(new MileageRefundHandler(releaseUseCase));
    refundDispatcher.register(new ExternalPgRefundHandler());

    orchestration = new TradeCancellationOrchestrationService(
      tradeRepo,
      paymentRepo,
      refundDispatcher,
    );
    useCase = new CancelTradeUseCase(orchestration);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Happy path — all cancellable states, no payment
  // ═══════════════════════════════════════════════════════════════════════════

  describe('happy path — cancellable states (no payment record)', () => {
    const cancellableStates: TradeState[] = [
      TradeState.PENDING,
      TradeState.IN_PAYMENT,
      TradeState.PAYMENT_FAILED,
      TradeState.IN_ESCROW,
      TradeState.DISPUTED,
    ];

    for (const fromState of cancellableStates) {
      it(`cancels a trade in ${fromState} state`, async () => {
        const trade = await seedTrade(tradeRepo, fromState);

        const result = await withContext(() =>
          useCase.execute({ tradeId: trade.id.value, reason: 'test cancel' }),
        );

        expect(result.isSuccess).toBe(true);
        expect(result.value.trade.state).toBe(TradeState.CANCELLED);
      });

      it(`persists CANCELLED for a ${fromState} trade`, async () => {
        const trade = await seedTrade(tradeRepo, fromState);

        await withContext(() =>
          useCase.execute({ tradeId: trade.id.value, reason: 'test cancel' }),
        );

        const reloaded = await tradeRepo.findById(trade.id);
        expect(reloaded!.state).toBe(TradeState.CANCELLED);
      });
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Happy path — with MILEAGE reservation release
  // ═══════════════════════════════════════════════════════════════════════════

  describe('happy path — MILEAGE reservation released on cancel', () => {
    it('returns REFUNDED status when MILEAGE payment + ACTIVE reservation', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({
          tradeId: trade.id.value,
          reason:  'Buyer cancelled',
          walletId,
          reservationId,
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.refundOutcome.status).toBe('REFUNDED');
    });

    it('REFUNDED outcome carries method MILEAGE', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value, 60_000, 'KRW',
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      const outcome = result.value.refundOutcome;
      expect(outcome.status).toBe('REFUNDED');
      if (outcome.status === 'REFUNDED') {
        expect(outcome.method).toBe(PaymentMethod.MILEAGE);
        expect(outcome.amount).toBe(60_000);
        expect(outcome.currency).toBe('KRW');
        expect(outcome.reference).toBe(reservationId);
        expect(outcome.refundedAt).toBeTruthy();
      }
    });

    it('buyer available balance is restored after MILEAGE refund', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value, 50_000,
      );

      const walletBefore    = await walletRepo.findById(WalletId.from(walletId));
      const availableBefore = walletBefore!.balance.available.amount;

      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      const walletAfter = await walletRepo.findById(WalletId.from(walletId));
      expect(walletAfter!.balance.available.amount).toBe(availableBefore + 50_000);
    });

    it('reservation status is RELEASED after MILEAGE refund', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      const wallet      = await walletRepo.findById(WalletId.from(walletId));
      const reservation = wallet!.allReservations.find((r) => r.id === reservationId);
      expect(reservation!.status).toBe(ReservationStatus.RELEASED);
    });

    it('trade is still CANCELLED when MILEAGE refund also succeeds', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // EXTERNAL_PG — PROVIDER_PENDING
  // ═══════════════════════════════════════════════════════════════════════════

  describe('EXTERNAL_PG payment — refundOutcome is PROVIDER_PENDING', () => {
    it('returns PROVIDER_PENDING for EXTERNAL_PG trade', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedExternalPgPayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.refundOutcome.status).toBe('PROVIDER_PENDING');
    });

    it('PROVIDER_PENDING outcome carries method EXTERNAL_PG', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedExternalPgPayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      const outcome = result.value.refundOutcome;
      if (outcome.status !== 'PROVIDER_PENDING') throw new Error('Expected PROVIDER_PENDING');
      expect(outcome.method).toBe(PaymentMethod.EXTERNAL_PG);
    });

    it('PROVIDER_PENDING outcome has a non-empty note', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedExternalPgPayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      const outcome = result.value.refundOutcome;
      if (outcome.status !== 'PROVIDER_PENDING') throw new Error('Expected PROVIDER_PENDING');
      expect(outcome.note.length).toBeGreaterThan(0);
    });

    it('trade is still CANCELLED when EXTERNAL_PG refund is PROVIDER_PENDING', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedExternalPgPayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // No payment record — refundOutcome is NO_PAYMENT
  // ═══════════════════════════════════════════════════════════════════════════

  describe('no payment record — refundOutcome.status is NO_PAYMENT', () => {
    it('returns NO_PAYMENT for PENDING trade with no payment record', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      expect(result.value.refundOutcome.status).toBe('NO_PAYMENT');
    });

    it('returns NO_PAYMENT for PAYMENT_FAILED trade with no payment record', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PAYMENT_FAILED);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      expect(result.value.refundOutcome.status).toBe('NO_PAYMENT');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Refund is best-effort — trade cancelled regardless
  // ═══════════════════════════════════════════════════════════════════════════

  describe('refund is best-effort — trade cancelled regardless of refund outcome', () => {
    it('cancels trade and reports SKIPPED when MILEAGE walletId does not exist', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reason:        'cancel',
          walletId:      '00000000-0000-4000-a000-000000000099',
          reservationId: '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
      expect(result.value.refundOutcome.status).toBe('SKIPPED');
    });

    it('cancels trade and reports SKIPPED when MILEAGE reservationId does not exist', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const wallet = await seedFundedWallet(walletRepo);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reason:        'cancel',
          walletId:      wallet.id.value,
          reservationId: '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
      expect(result.value.refundOutcome.status).toBe('SKIPPED');
    });

    it('cancels trade and reports SKIPPED when MILEAGE reservation is already SETTLED', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // Settle the reservation (simulates what processPayment did for MILEAGE)
      await commitUseCase.execute({ walletId, reservationId, correlationId: 'seed' });

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
      expect(result.value.refundOutcome.status).toBe('SKIPPED');
    });

    it('cancels trade and reports SKIPPED when MILEAGE reservation is already RELEASED', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      // Release the reservation ahead of time
      await releaseUseCase.execute({ walletId, reservationId, correlationId: 'seed' });

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
      expect(result.value.refundOutcome.status).toBe('SKIPPED');
    });

    it('SKIPPED result includes a non-empty reason string', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reason:        'cancel',
          walletId:      '00000000-0000-4000-a000-000000000099',
          reservationId: '00000000-0000-4000-a000-000000000099',
        }),
      );

      const outcome = result.value.refundOutcome;
      expect(outcome.status).toBe('SKIPPED');
      if (outcome.status === 'SKIPPED') {
        expect(typeof outcome.reason).toBe('string');
        expect(outcome.reason.length).toBeGreaterThan(0);
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // cancelledFromState recorded correctly
  // ═══════════════════════════════════════════════════════════════════════════

  describe('cancelledFromState is recorded in trade snapshot and events', () => {
    it('records the pre-cancellation state in the response DTO', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      expect(result.value.trade.cancelledFromState).toBe(TradeState.IN_ESCROW);
    });

    it('records reason in the response DTO', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.PENDING);
      const reason = 'Price was wrong';

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason }),
      );

      expect(result.value.trade.reason).toBe(reason);
    });

    it('TradeCancellationApplicationEvent carries cancelledFromState', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.DISPUTED);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'Dispute resolved — cancel' }),
      );

      const events   = result.value.pendingEvents;
      const appEvent = events[events.length - 1] as TradeCancellationApplicationEvent;
      expect(appEvent.cancelledFromState).toBe(TradeState.DISPUTED);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // pendingEvents
  // ═══════════════════════════════════════════════════════════════════════════

  describe('pendingEvents', () => {
    it('contains at least two events on success', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      expect(result.value.pendingEvents.length).toBeGreaterThanOrEqual(2);
    });

    it('includes TradeCancelled domain event (type = "trade.trade.cancelled")', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      const domainEvent = result.value.pendingEvents.find(
        (e) => e.eventType === 'trade.trade.cancelled',
      );
      expect(domainEvent).toBeDefined();
      expect(domainEvent!.aggregateId).toBe(trade.id.value);
    });

    it('includes TradeCancellationApplicationEvent as the last event', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      const events = result.value.pendingEvents;
      const last   = events[events.length - 1];
      expect(last).toBeInstanceOf(TradeCancellationApplicationEvent);
      expect(last.eventType).toBe('application.trade.cancellation');
    });

    it('TradeCancellationApplicationEvent has refund when MILEAGE reservation was released', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value, 40_000);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value, 40_000,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel', walletId, reservationId }),
      );

      const events   = result.value.pendingEvents;
      const appEvent = events[events.length - 1] as TradeCancellationApplicationEvent;
      expect(appEvent.refund).toBeDefined();
      expect(appEvent.refund!.amount).toBe(40_000);
      expect(appEvent.refund!.method).toBe(PaymentMethod.MILEAGE);
    });

    it('TradeCancellationApplicationEvent has no refund when no payment exists', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      const events   = result.value.pendingEvents;
      const appEvent = events[events.length - 1] as TradeCancellationApplicationEvent;
      expect(appEvent.refund).toBeUndefined();
    });

    it('TradeCancellationApplicationEvent has no refund when EXTERNAL_PG (PROVIDER_PENDING)', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedExternalPgPayment(paymentRepo, trade.id.value);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'cancel' }),
      );

      const events   = result.value.pendingEvents;
      const appEvent = events[events.length - 1] as TradeCancellationApplicationEvent;
      // PROVIDER_PENDING → refund not yet confirmed → event.refund is absent
      expect(appEvent.refund).toBeUndefined();
    });

    it('all events carry the correlationId from the request context', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      for (const event of result.value.pendingEvents) {
        expect(event.correlationId).toBe('corr-cancel-test');
      }
    });

    it('pendingEvents have unique eventIds', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      const ids = result.value.pendingEvents.map((e) => e.eventId);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Guards — non-cancellable states
  // ═══════════════════════════════════════════════════════════════════════════

  describe('guards — non-cancellable states', () => {
    it('returns TradeCancellationNotAllowedException for COMPLETED trade', async () => {
      // Drive a trade all the way to COMPLETED
      const trade  = await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );
      await commitUseCase.execute({ walletId, reservationId, correlationId: 'seed' });
      const loaded = await tradeRepo.findById(trade.id);
      loaded!.confirmDelivery('seed');
      await tradeRepo.save(loaded!);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'too late' }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCancellationNotAllowedException);
      expect((result.error as TradeCancellationNotAllowedException).httpStatus).toBe(409);
      expect((result.error as TradeCancellationNotAllowedException).code)
        .toBe('TRADE_CANCELLATION_NOT_ALLOWED');
    });

    it('returns TradeCancellationNotAllowedException for already CANCELLED trade', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      // First cancellation
      await withContext(() => useCase.execute({ tradeId: trade.id.value, reason: 'first' }));

      // Second cancellation — already CANCELLED
      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'duplicate' }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCancellationNotAllowedException);
      expect(result.error.message).toContain('CANCELLED');
    });

    it('returns TradeCancellationNotAllowedException for SUSPENDED trade', async () => {
      // SUSPENDED → CANCELLED is not permitted by the domain transition table.
      const trade = Trade.create({
        buyerId: 'b', sellerId: 's', type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      trade.initiatePayment('c');
      trade.suspend('risk-flag-001', 'c');
      await tradeRepo.save(trade);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'risk resolved, cancel' }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(TradeCancellationNotAllowedException);
      expect(result.error.message).toContain('SUSPENDED');
    });

    it('wallet is never touched when the state guard fires', async () => {
      // Guard fires before step 2 (payment load) and step 3 (refund dispatch).
      // The releaseUseCase spy confirms the wallet is never accessed.
      const trade = Trade.create({
        buyerId: 'b', sellerId: 's', type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      trade.initiatePayment('c');
      trade.suspend('risk-flag-001', 'c');
      await tradeRepo.save(trade);

      const releaseSpy = jest.spyOn(releaseUseCase, 'execute');

      await withContext(() =>
        useCase.execute({
          tradeId:       trade.id.value,
          reason:        'cancel',
          walletId:      '00000000-0000-4000-a000-000000000099',
          reservationId: '00000000-0000-4000-a000-000000000099',
        }),
      );

      expect(releaseSpy).not.toHaveBeenCalled();
      releaseSpy.mockRestore();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Guard — trade not found
  // ═══════════════════════════════════════════════════════════════════════════

  describe('trade not found', () => {
    it('returns NotFoundException when tradeId does not exist', async () => {
      const result = await withContext(() =>
        useCase.execute({
          tradeId: '00000000-0000-4000-a000-000000000001',
          reason:  'cancel',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(NotFoundException);
      expect(result.error.message).toContain('Trade');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Response shape
  // ═══════════════════════════════════════════════════════════════════════════

  describe('response shape', () => {
    it('trade.state is TradeState.CANCELLED', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      expect(result.value.trade.state).toBe(TradeState.CANCELLED);
    });

    it('trade snapshot includes buyerId and sellerId', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING, 'buyer-abc', 'seller-xyz');

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      expect(result.value.trade.buyerId).toBe('buyer-abc');
      expect(result.value.trade.sellerId).toBe('seller-xyz');
    });

    it('trade.cancelledAt is a Date instance', async () => {
      const trade = await seedTrade(tradeRepo, TradeState.PENDING);

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test' }),
      );

      expect(result.value.trade.cancelledAt).toBeInstanceOf(Date);
    });

    it('refundOutcome.refundedAt is an ISO 8601 string when REFUNDED', async () => {
      const trade  = await seedTrade(tradeRepo, TradeState.IN_PAYMENT);
      await seedMileagePayment(paymentRepo, trade.id.value);
      const { walletId, reservationId } = await seedActiveReservation(
        walletRepo, reserveUseCase, trade.id.value,
      );

      const result = await withContext(() =>
        useCase.execute({ tradeId: trade.id.value, reason: 'test', walletId, reservationId }),
      );

      const outcome = result.value.refundOutcome;
      if (outcome.status === 'REFUNDED') {
        expect(new Date(outcome.refundedAt).toISOString()).toBe(outcome.refundedAt);
      }
    });
  });
});
