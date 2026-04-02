import { jest } from '@jest/globals';
import { v4 as uuidv4 } from 'uuid';
import { ProcessPaymentUseCase } from './ProcessPaymentUseCase';
import { ProcessPaymentRequestDto } from '../dtos/ProcessPaymentRequest.dto';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryWalletRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryRiskLogRepository } from '../../domains/risk/infrastructure/persistence/InMemoryRiskLogRepository';
import { AllowAllRiskCheckService } from '../../domains/risk/application/services/AllowAllRiskCheckService';
import { IRiskCheckService } from '../../domains/risk/domain/service/IRiskCheckService';
import { RiskCheckRequest } from '../../domains/risk/domain/service/RiskCheckRequest';
import { RiskDecision } from '../../domains/risk/domain/model/RiskDecision';
import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskBlockedException } from '../exceptions/RiskExceptions';
import { PaymentGatewayResolver } from '../../domains/payment/application/services/PaymentGatewayResolver';
import { MileagePaymentGateway } from '../../domains/payment/infrastructure/gateways/MileagePaymentGateway';
import { ExternalPaymentGateway } from '../../domains/payment/infrastructure/gateways/ExternalPaymentGateway';
import { WalletPaymentPortAdapter } from '../../domains/payment/infrastructure/adapters/WalletPaymentPortAdapter';
import { CommitReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/CommitReservedWalletAmountUseCase';
import { ReleaseReservedWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReleaseReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from '../../domains/wallet/application/use-cases/ReserveWalletAmountUseCase';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { PaymentRequest } from '../../domains/payment/domain/entities/PaymentRequest.entity';
import { WalletAccount } from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money } from '../../domains/wallet/domain/value-objects/Money.vo';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus } from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { TradeId } from '../../domains/trade/domain/value-objects/TradeId.vo';
import { RequestContext } from '../../infrastructure/context/RequestContext';

// ─── Stub risk service factory ────────────────────────────────────────────────

/**
 * Build a minimal fake IRiskCheckService that returns the given decision type.
 * Used to test BLOCK and FLAG branches without wiring the full rule engine.
 */
function makeStubRiskService(
  type:   RiskDecisionType,
  extras: Partial<RiskDecision> = {},
): IRiskCheckService {
  return {
    check: async (req: RiskCheckRequest): Promise<RiskDecision> => ({
      decisionId:    'stub-decision-id',
      buyerId:       req.buyerId,
      sellerId:      req.sellerId,
      trigger:       req.trigger,
      type,
      decidedAt:     new Date(),
      correlationId: req.correlationId,
      ...extras,
    }),
  };
}

// ─── Context helpers ──────────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-test',
      correlationId: 'corr-test',
      method:        'POST',
      path:          '/api/v1/payments/process',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Test fixtures ────────────────────────────────────────────────────────────

const BUYER_ID  = 'usr_buyer';
const SELLER_ID = 'usr_seller';
const AMOUNT    = 50_000;
const CURRENCY  = 'KRW';

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('ProcessPaymentUseCase', () => {
  let tradeRepo:    InMemoryTradeRepository;
  let paymentRepo:  InMemoryPaymentRequestRepository;
  let walletRepo:   InMemoryWalletRepository;
  let riskLogRepo:  InMemoryRiskLogRepository;

  let commitUseCase:      CommitReservedWalletAmountUseCase;
  let releaseUseCase:     ReleaseReservedWalletAmountUseCase;
  let reserveUseCase:     ReserveWalletAmountUseCase;
  let riskCheckService:   AllowAllRiskCheckService;

  let walletPortAdapter: WalletPaymentPortAdapter;
  let gatewayResolver:   PaymentGatewayResolver;

  let useCase: ProcessPaymentUseCase;

  // ─── Aggregate factories ─────────────────────────────────────────────────

  /** Create and save a Trade in IN_PAYMENT state. */
  async function seedTrade(): Promise<Trade> {
    const trade = Trade.create({
      buyerId:       BUYER_ID,
      sellerId:      SELLER_ID,
      type:          TradeType.ITEM_FOR_CASH,
      correlationId: 'corr-seed',
    });
    trade.initiatePayment('corr-seed');
    await tradeRepo.save(trade);
    return trade;
  }

  /** Create and save a PENDING PaymentRequest linked to the given trade. */
  async function seedPayment(
    tradeId: string,
    method: PaymentMethod = PaymentMethod.MILEAGE,
  ): Promise<PaymentRequest> {
    const payment = PaymentRequest.create({
      tradeId,
      payerId:       BUYER_ID,
      amount:        AMOUNT,
      currency:      CURRENCY,
      paymentMethod: method,
      correlationId: 'corr-seed',
    });
    await paymentRepo.save(payment);
    return payment;
  }

  /** Open a wallet for BUYER_ID, credit it, and save. Returns the wallet. */
  async function seedWallet(balance: number = AMOUNT): Promise<WalletAccount> {
    const wallet = WalletAccount.open({
      userId:        BUYER_ID,
      currency:      CURRENCY,
      correlationId: 'corr-seed',
    });
    if (balance > 0) {
      wallet.credit(
        Money.of(balance, CURRENCY),
        { referenceId: 'seed-deposit', referenceType: 'deposit' },
        'corr-seed',
      );
    }
    await walletRepo.save(wallet);
    return wallet;
  }

  beforeEach(() => {
    tradeRepo   = new InMemoryTradeRepository();
    paymentRepo = new InMemoryPaymentRequestRepository();
    walletRepo  = new InMemoryWalletRepository();
    riskLogRepo = new InMemoryRiskLogRepository();

    commitUseCase      = new CommitReservedWalletAmountUseCase(walletRepo);
    releaseUseCase     = new ReleaseReservedWalletAmountUseCase(walletRepo);
    reserveUseCase     = new ReserveWalletAmountUseCase(walletRepo);
    riskCheckService   = new AllowAllRiskCheckService(riskLogRepo);

    walletPortAdapter = new WalletPaymentPortAdapter(commitUseCase, releaseUseCase);

    gatewayResolver = new PaymentGatewayResolver();
    gatewayResolver.register(new MileagePaymentGateway(walletPortAdapter));
    gatewayResolver.register(new ExternalPaymentGateway());

    useCase = new ProcessPaymentUseCase(
      tradeRepo,
      paymentRepo,
      gatewayResolver,
      reserveUseCase,
      releaseUseCase,
      riskCheckService,
    );
  });

  // ─── Happy path — MILEAGE ────────────────────────────────────────────────

  describe('MILEAGE — happy path', () => {
    it('returns a success Result', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         wallet.id.value,
        }),
      );

      expect(result.isSuccess).toBe(true);
    });

    it('payment status is SUCCEEDED', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(result.value.payment.status).toBe(PaymentStatus.SUCCEEDED);
    });

    it('trade state is IN_ESCROW', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(result.value.trade.state).toBe(TradeState.IN_ESCROW);
    });

    it('response includes reservationInfo for MILEAGE', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(result.value.wallet).toBeDefined();
      expect(result.value.wallet!.walletId).toBe(wallet.id.value);
      expect(result.value.wallet!.reservationId).toBeTruthy();
    });

    it('persists the payment as SUCCEEDED', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(payment.id.value));
      expect(stored!.status).toBe(PaymentStatus.SUCCEEDED);
    });

    it('persists the trade as IN_ESCROW', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const stored = await tradeRepo.findById(TradeId.from(trade.id.value));
      expect(stored!.state).toBe(TradeState.IN_ESCROW);
    });

    it('wallet balance is reduced after successful charge', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet(AMOUNT);

      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const { WalletId } = await import('../../domains/wallet/domain/value-objects/WalletId.vo');
      const balance = await walletRepo.getBalance(WalletId.from(wallet.id.value));
      // After settle: available = 0, reserved = 0
      expect(balance!.available.amount).toBe(0);
      expect(balance!.reserved.amount).toBe(0);
    });

    it('transactionId in response matches a recorded transaction', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(payment.id.value));
      const txs = stored!.transactions;
      expect(txs.some((t) => t.id === result.value.payment.transaction.transactionId)).toBe(true);
    });
  });

  // ─── Happy path — EXTERNAL_PG ────────────────────────────────────────────

  describe('EXTERNAL_PG — happy path (Phase 1 stub)', () => {
    it('succeeds without a walletId', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(result.value.trade.state).toBe(TradeState.IN_ESCROW);
    });

    it('response does NOT include reservation for EXTERNAL_PG', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.value.wallet).toBeUndefined();
    });
  });

  // ─── Scenario A: reservation fails ───────────────────────────────────────

  describe('Scenario A — wallet reservation fails', () => {
    it('returns WalletReservationFailedException when balance is insufficient', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      // Wallet has 0 balance — reservation must fail
      await seedWallet(0);
      const wallet = await walletRepo.findByUserId(BUYER_ID, CURRENCY);

      const result = await withContext(() =>
        useCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         wallet!.id.value,
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('WALLET_RESERVATION_FAILED');
      expect((result.error as any).httpStatus).toBe(422);
    });

    it('payment is NOT started when reservation fails (still PENDING)', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      await seedWallet(0);
      const wallet = await walletRepo.findByUserId(BUYER_ID, CURRENCY);

      await withContext(() =>
        useCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         wallet!.id.value,
        }),
      );

      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(payment.id.value));
      expect(stored!.status).toBe(PaymentStatus.PENDING);
    });

    it('trade remains IN_PAYMENT when reservation fails', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      await seedWallet(0);
      const wallet = await walletRepo.findByUserId(BUYER_ID, CURRENCY);

      await withContext(() =>
        useCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         wallet!.id.value,
        }),
      );

      const stored = await tradeRepo.findById(TradeId.from(trade.id.value));
      expect(stored!.state).toBe(TradeState.IN_PAYMENT);
    });

    it('returns NotFoundException when walletId does not exist', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);

      const result = await withContext(() =>
        useCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         uuidv4(), // non-existent
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('WALLET_RESERVATION_FAILED');
    });
  });

  // ─── Scenario B: charge fails — compensation ─────────────────────────────

  describe('Scenario B — charge fails: compensation applied', () => {
    it('returns PaymentChargeFailedException', async () => {
      // Use a failing gateway: MILEAGE gateway will fail because reservation
      // was placed successfully but the settle step encounters an issue.
      // Simulate by using a wallet where the reservation is pre-expired.
      // Easier to simulate: use a custom IWalletPaymentPort that always returns FAILED.
      const failingWalletPort = {
        settleReservation: async () => ({ status: 'FAILED' as const, reason: 'settlement-rejected' }),
        releaseReservation: async () => ({ status: 'RELEASED' as const }),
      };

      const failingResolver = new PaymentGatewayResolver();
      failingResolver.register(new MileagePaymentGateway(failingWalletPort));

      const failingUseCase = new ProcessPaymentUseCase(
        tradeRepo,
        paymentRepo,
        failingResolver,
        reserveUseCase,
        releaseUseCase,
        riskCheckService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        failingUseCase.execute({
          paymentRequestId: payment.id.value,
          walletId:         wallet.id.value,
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('PAYMENT_CHARGE_FAILED');
      expect((result.error as any).httpStatus).toBe(402);
    });

    it('payment is persisted as FAILED after charge failure', async () => {
      const failingWalletPort = {
        settleReservation: async () => ({ status: 'FAILED' as const, reason: 'declined' }),
        releaseReservation: async () => ({ status: 'RELEASED' as const }),
      };
      const failingResolver = new PaymentGatewayResolver();
      failingResolver.register(new MileagePaymentGateway(failingWalletPort));
      const failingUseCase = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, failingResolver, reserveUseCase, releaseUseCase, riskCheckService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      await withContext(() =>
        failingUseCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(payment.id.value));
      expect(stored!.status).toBe(PaymentStatus.FAILED);
    });

    it('trade is moved to PAYMENT_FAILED after charge failure', async () => {
      const failingWalletPort = {
        settleReservation: async () => ({ status: 'FAILED' as const, reason: 'declined' }),
        releaseReservation: async () => ({ status: 'RELEASED' as const }),
      };
      const failingResolver = new PaymentGatewayResolver();
      failingResolver.register(new MileagePaymentGateway(failingWalletPort));
      const failingUseCase = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, failingResolver, reserveUseCase, releaseUseCase, riskCheckService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      await withContext(() =>
        failingUseCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const stored = await tradeRepo.findById(TradeId.from(trade.id.value));
      expect(stored!.state).toBe(TradeState.PAYMENT_FAILED);
    });

    it('wallet reservation is released after MILEAGE charge failure', async () => {
      const failingWalletPort = {
        settleReservation:  async () => ({ status: 'FAILED' as const, reason: 'declined' }),
        releaseReservation: async () => ({ status: 'RELEASED' as const }),
      };
      const failingResolver = new PaymentGatewayResolver();
      failingResolver.register(new MileagePaymentGateway(failingWalletPort));

      // Spy on the release use case — compensation calls _releaseUseCase.execute()
      // directly (not the gateway's wallet port), so we verify at that layer.
      const releaseSpy = jest.spyOn(releaseUseCase, 'execute');

      const failingUseCase = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, failingResolver, reserveUseCase, releaseUseCase, riskCheckService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      await withContext(() =>
        failingUseCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(releaseSpy).toHaveBeenCalledTimes(1);
      releaseSpy.mockRestore();
    });

    it('wallet available balance is restored after MILEAGE charge failure', async () => {
      // Use a wallet port that fails on settle but the release uses the REAL wallet repo
      const failingSettlePort = {
        settleReservation:  async () => ({ status: 'FAILED' as const, reason: 'declined' }),
        releaseReservation: walletPortAdapter.releaseReservation.bind(walletPortAdapter),
      };
      const failingResolver = new PaymentGatewayResolver();
      failingResolver.register(new MileagePaymentGateway(failingSettlePort));
      const failingUseCase = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, failingResolver, reserveUseCase, releaseUseCase, riskCheckService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet(AMOUNT);

      await withContext(() =>
        failingUseCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      const { WalletId } = await import('../../domains/wallet/domain/value-objects/WalletId.vo');
      const balance = await walletRepo.getBalance(WalletId.from(wallet.id.value));
      // Reserve was placed, charge failed, reserve was released → balance restored
      expect(balance!.available.amount).toBe(AMOUNT);
      expect(balance!.reserved.amount).toBe(0);
    });
  });

  // ─── Guard: PaymentRequest not found ────────────────────────────────────

  describe('guard: payment request not found', () => {
    it('returns NotFoundException for unknown paymentRequestId', async () => {
      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: uuidv4() }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
      expect((result.error as any).httpStatus).toBe(404);
    });
  });

  // ─── Guard: payment not in PENDING ──────────────────────────────────────

  describe('guard: payment not in PENDING status', () => {
    it('returns PaymentNotProcessableException when payment is already SUCCEEDED', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value);
      const wallet  = await seedWallet();

      // Process once to succeed it
      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      // Re-seed wallet (original is exhausted) and try again
      const wallet2 = await seedWallet(AMOUNT * 2);
      const result  = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet2.id.value }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('PAYMENT_NOT_PROCESSABLE');
      expect((result.error as any).httpStatus).toBe(409);
    });
  });

  // ─── Guard: trade not in IN_PAYMENT ─────────────────────────────────────

  describe('guard: trade not in IN_PAYMENT state', () => {
    it('returns TradeNotInPaymentException when trade is in PENDING state', async () => {
      // Create a trade that stays in PENDING (no initiatePayment called)
      const pendingTrade = Trade.create({
        buyerId: BUYER_ID, sellerId: SELLER_ID, type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      await tradeRepo.save(pendingTrade);

      const payment = await seedPayment(pendingTrade.id.value);
      const wallet  = await seedWallet();

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('TRADE_NOT_IN_PAYMENT');
      expect((result.error as any).httpStatus).toBe(409);
    });
  });

  // ─── Guard: walletId required for MILEAGE ───────────────────────────────

  describe('guard: walletId required for MILEAGE payments', () => {
    it('returns WalletIdRequiredForMileageException when walletId is absent', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.MILEAGE);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }), // no walletId
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('WALLET_ID_REQUIRED');
      expect((result.error as any).httpStatus).toBe(400);
    });
  });

  // ─── Guard: trade not found ──────────────────────────────────────────────

  describe('guard: trade not found', () => {
    it('returns NotFoundException when linked trade does not exist', async () => {
      const fakeTrade = Trade.create({
        buyerId: BUYER_ID, sellerId: SELLER_ID, type: TradeType.ITEM_FOR_CASH, correlationId: 'c',
      });
      // Do NOT save the trade — it is "orphaned"
      const payment = PaymentRequest.create({
        tradeId:       fakeTrade.id.value,
        payerId:       BUYER_ID,
        amount:        AMOUNT,
        currency:      CURRENCY,
        paymentMethod: PaymentMethod.EXTERNAL_PG,
        correlationId: 'c',
      });
      await paymentRepo.save(payment);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Guard: unsupported payment method ──────────────────────────────────

  describe('guard: unsupported payment method', () => {
    it('returns UnsupportedPaymentMethodException for MILEAGE_AND_PG', async () => {
      const trade = await seedTrade();
      // Force MILEAGE_AND_PG by creating payment directly with snapshot
      const payment = PaymentRequest.create({
        tradeId:       trade.id.value,
        payerId:       BUYER_ID,
        amount:        AMOUNT,
        currency:      CURRENCY,
        paymentMethod: PaymentMethod.MILEAGE_AND_PG,
        correlationId: 'c',
      });
      await paymentRepo.save(payment);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('UNSUPPORTED_PAYMENT_METHOD');
      expect((result.error as any).httpStatus).toBe(422);
    });
  });

  // ─── Response shape ──────────────────────────────────────────────────────

  describe('response shape', () => {
    it('includes paymentId, status, transactionId', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.value.payment).toHaveProperty('paymentId');
      expect(result.value.payment).toHaveProperty('status');
      expect(result.value.payment).toHaveProperty('transaction');
    });

    it('includes tradeId and state', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(result.value.trade).toHaveProperty('tradeId');
      expect(result.value.trade).toHaveProperty('state');
    });
  });

  // ─── Risk check (PAYMENT_PROCESSING) ────────────────────────────────────────

  describe('risk check', () => {
    // ── Invocation ─────────────────────────────────────────────────────────

    it('calls the risk check service on every payment processing attempt', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('passes the correct trigger (PAYMENT_PROCESSING) to the risk service', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      expect(spy.mock.calls[0][0].trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
      spy.mockRestore();
    });

    it('passes tradeId from the loaded trade', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      expect(spy.mock.calls[0][0].tradeId).toBe(trade.id.value);
      spy.mockRestore();
    });

    it('passes buyerId and sellerId from the trade', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      const req = spy.mock.calls[0][0];
      expect(req.buyerId).toBe(BUYER_ID);
      expect(req.sellerId).toBe(SELLER_ID);
      spy.mockRestore();
    });

    it('passes amount, currency, and paymentMethod from the payment', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      const req = spy.mock.calls[0][0];
      expect(req.amount).toBe(AMOUNT);
      expect(req.currency).toBe(CURRENCY);
      expect(req.paymentMethod).toBe(PaymentMethod.EXTERNAL_PG);
      spy.mockRestore();
    });

    it('logs the risk decision to the risk log repository', async () => {
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      expect(riskLogRepo.size).toBe(1);
      expect(riskLogRepo.all[0].trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
    });

    // ── ALLOW — proceeds normally ───────────────────────────────────────────

    it('ALLOW — proceeds normally and returns success', async () => {
      const allowService = makeStubRiskService(RiskDecisionType.ALLOW);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, allowService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.IN_ESCROW);
    });

    // ── FLAG — logged, flow continues ──────────────────────────────────────

    it('FLAG — proceeds normally (payment is charged, trade enters escrow)', async () => {
      const flagService = makeStubRiskService(RiskDecisionType.FLAG);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, flagService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.payment.status).toBe(PaymentStatus.SUCCEEDED);
      expect(result.value.trade.state).toBe(TradeState.IN_ESCROW);
    });

    // ── BLOCK — hard stop, no side effects ─────────────────────────────────

    it('BLOCK — returns RiskBlockedException (403)', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(RiskBlockedException);
      expect((result.error as RiskBlockedException).httpStatus).toBe(403);
      expect((result.error as RiskBlockedException).code).toBe('RISK_BLOCKED');
    });

    it('BLOCK — trigger field on the exception is PAYMENT_PROCESSING', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      expect((result.error as RiskBlockedException).trigger).toBe(RiskCheckTrigger.PAYMENT_PROCESSING);
    });

    it('BLOCK — reason and ruleId are forwarded from the risk decision', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK, {
        reason: 'Buyer account is blocked',
        ruleId: 'blocked-entity',
      });
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      const result = await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      const err = result.error as RiskBlockedException;
      expect(err.reason).toBe('Buyer account is blocked');
      expect(err.ruleId).toBe('blocked-entity');
    });

    it('BLOCK — payment remains PENDING (can be retried after remediation)', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(payment.id.value));
      expect(stored!.status).toBe(PaymentStatus.PENDING);
    });

    it('BLOCK — trade remains IN_PAYMENT (state is unchanged)', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);

      await withContext(() => uc.execute({ paymentRequestId: payment.id.value }));

      const stored = await tradeRepo.findById(TradeId.from(trade.id.value));
      expect(stored!.state).toBe(TradeState.IN_PAYMENT);
    });

    it('BLOCK — wallet funds are NOT reserved for MILEAGE payment', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new ProcessPaymentUseCase(
        tradeRepo, paymentRepo, gatewayResolver, reserveUseCase, releaseUseCase, blockService,
      );

      const reserveSpy = jest.spyOn(reserveUseCase, 'execute');

      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.MILEAGE);
      const wallet  = await seedWallet();

      await withContext(() =>
        uc.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      expect(reserveSpy).not.toHaveBeenCalled();
      reserveSpy.mockRestore();
    });

    // ── Ordering: risk check runs AFTER all entity guards ─────────────────

    it('risk check is NOT called when the payment request does not exist', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() =>
        useCase.execute({ paymentRequestId: uuidv4() }),
      );

      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('risk check is NOT called when the payment is not in PENDING status', async () => {
      const spy   = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = await seedPayment(trade.id.value, PaymentMethod.EXTERNAL_PG);
      const wallet  = await seedWallet();

      // Process once to move payment to SUCCEEDED
      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value, walletId: wallet.id.value }),
      );

      spy.mockClear();

      // Attempt again — guard fires before risk check
      await withContext(() =>
        useCase.execute({ paymentRequestId: payment.id.value }),
      );

      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('risk check is NOT called for unsupported payment methods', async () => {
      const spy  = jest.spyOn(riskCheckService, 'check');
      const trade   = await seedTrade();
      const payment = PaymentRequest.create({
        tradeId: trade.id.value, payerId: BUYER_ID,
        amount: AMOUNT, currency: CURRENCY,
        paymentMethod: PaymentMethod.MILEAGE_AND_PG,
        correlationId: 'c',
      });
      await paymentRepo.save(payment);

      await withContext(() => useCase.execute({ paymentRequestId: payment.id.value }));

      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });
  });
});
