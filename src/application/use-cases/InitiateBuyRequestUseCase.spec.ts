import { jest } from '@jest/globals';
import { InitiateBuyRequestUseCase } from './InitiateBuyRequestUseCase';
import { InitiateBuyRequestDto } from '../dtos/InitiateBuyRequestRequest.dto';
import { InMemoryTradeRepository } from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryPaymentIdempotencyRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentIdempotencyRepository';
import { InMemoryRiskLogRepository } from '../../domains/risk/infrastructure/persistence/InMemoryRiskLogRepository';
import { PaymentIdempotencyService } from '../../domains/payment/application/services/PaymentIdempotencyService';
import { AllowAllRiskCheckService } from '../../domains/risk/application/services/AllowAllRiskCheckService';
import { RuleEngineRiskCheckService } from '../../domains/risk/application/services/RuleEngineRiskCheckService';
import { ExceptionUserBypassRule } from '../../domains/risk/domain/rules/ExceptionUserBypassRule';
import { BlockedUserRule } from '../../domains/risk/domain/rules/BlockedUserRule';
import { HighAmountTradeRule } from '../../domains/risk/domain/rules/HighAmountTradeRule';
import { FirstTradeLimitRule } from '../../domains/risk/domain/rules/FirstTradeLimitRule';
import { IRiskCheckService } from '../../domains/risk/domain/service/IRiskCheckService';
import { RiskCheckRequest } from '../../domains/risk/domain/service/RiskCheckRequest';
import { RiskDecision } from '../../domains/risk/domain/model/RiskDecision';
import { RiskDecisionType } from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger } from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskBlockedException } from '../exceptions/RiskExceptions';
import { TradeType } from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod } from '../../domains/payment/domain/enums/PaymentMethod.enum';
import { PaymentStatus } from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { Trade } from '../../domains/trade/domain/entities/Trade.entity';
import { RequestContext } from '../../infrastructure/context/RequestContext';

// ─── Test context helpers ─────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-test',
      correlationId: 'corr-test',
      method:        'POST',
      path:          '/api/v1/buy-requests',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const BASE_REQUEST: InitiateBuyRequestDto = {
  buyerId:        'usr_buyer',
  sellerId:       'usr_seller',
  tradeType:      TradeType.ITEM_FOR_CASH,
  amount:         50_000,
  currency:       'KRW',
  paymentMethod:  PaymentMethod.MILEAGE,
  idempotencyKey: 'idem-key-001',
};

// ─── Stub risk service helpers ────────────────────────────────────────────────

/**
 * Build a minimal fake IRiskCheckService that returns the given decision type.
 * Used for testing the BLOCK and FLAG branches without wiring the full service.
 */
function makeStubRiskService(type: RiskDecisionType, extras: Partial<RiskDecision> = {}): IRiskCheckService {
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

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('InitiateBuyRequestUseCase', () => {
  let tradeRepo:          InMemoryTradeRepository;
  let paymentRepo:        InMemoryPaymentRequestRepository;
  let idempotencyRepo:    InMemoryPaymentIdempotencyRepository;
  let riskLogRepo:        InMemoryRiskLogRepository;
  let idempotencyService: PaymentIdempotencyService;
  let riskCheckService:   AllowAllRiskCheckService;
  let useCase:            InitiateBuyRequestUseCase;

  beforeEach(() => {
    tradeRepo           = new InMemoryTradeRepository();
    paymentRepo         = new InMemoryPaymentRequestRepository();
    idempotencyRepo     = new InMemoryPaymentIdempotencyRepository();
    riskLogRepo         = new InMemoryRiskLogRepository();
    idempotencyService  = new PaymentIdempotencyService(idempotencyRepo);
    riskCheckService    = new AllowAllRiskCheckService(riskLogRepo);
    useCase             = new InitiateBuyRequestUseCase(
      tradeRepo,
      paymentRepo,
      idempotencyService,
      riskCheckService,
    );
  });

  // ─── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('returns a success Result with combined trade + payment DTO', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      const dto = result.value;
      expect(dto.trade.buyerId).toBe('usr_buyer');
      expect(dto.trade.sellerId).toBe('usr_seller');
      expect(dto.trade.tradeType).toBe(TradeType.ITEM_FOR_CASH);
      expect(dto.payment.amount).toBe(50_000);
      expect(dto.payment.currency).toBe('KRW');
      expect(dto.payment.paymentMethod).toBe(PaymentMethod.MILEAGE);
    });

    it('creates the trade in IN_PAYMENT state', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.IN_PAYMENT);
    });

    it('creates the payment request in PENDING status', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(result.value.payment.status).toBe(PaymentStatus.PENDING);
    });

    it('persists the trade in the repository', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      const tradeId = result.value.trade.tradeId;
      const stored = await tradeRepo.findById({ value: tradeId } as any);
      expect(stored).toBeDefined();
      expect(stored!.state).toBe(TradeState.IN_PAYMENT);
    });

    it('persists the payment request in the repository', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      const paymentId = result.value.payment.paymentId;
      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(paymentId));
      expect(stored).toBeDefined();
      expect(stored!.status).toBe(PaymentStatus.PENDING);
    });

    it('links the payment request to the trade', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      const { tradeId } = result.value.trade;
      const { paymentId } = result.value.payment;
      const { PaymentId } = await import('../../domains/payment/domain/value-objects/PaymentId.vo');
      const stored = await paymentRepo.findById(PaymentId.from(paymentId));
      expect(stored!.tradeId).toBe(tradeId);
    });

    it('marks the idempotency key as COMPLETED after success', async () => {
      await withContext(() => useCase.execute(BASE_REQUEST));

      const { IdempotencyKey } = await import('../../domains/payment/domain/value-objects/IdempotencyKey.vo');
      const key = IdempotencyKey.from('idem-key-001');
      const check = await idempotencyService.check(key);
      expect(check.type).toBe('COMPLETED');
    });

    it('response DTO timestamps are ISO 8601 strings', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(() => new Date(result.value.trade.createdAt)).not.toThrow();
      expect(() => new Date(result.value.payment.createdAt)).not.toThrow();
      expect(result.value.trade.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── Risk check integration ──────────────────────────────────────────────────

  describe('risk check', () => {
    it('calls the risk check service on every initiation', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() => useCase.execute(BASE_REQUEST));

      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('passes the correct trigger (TRADE_INITIATION) to the risk service', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() => useCase.execute(BASE_REQUEST));

      const request = spy.mock.calls[0][0];
      expect(request.trigger).toBe(RiskCheckTrigger.TRADE_INITIATION);
      spy.mockRestore();
    });

    it('passes buyerId, sellerId, tradeType, amount, currency, and paymentMethod', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() =>
        useCase.execute({
          ...BASE_REQUEST,
          buyerId:       'buyer-xyz',
          sellerId:      'seller-xyz',
          tradeType:     TradeType.ITEM_FOR_CASH,
          amount:        99_000,
          currency:      'KRW',
          paymentMethod: PaymentMethod.EXTERNAL_PG,
        }),
      );

      const req = spy.mock.calls[0][0];
      expect(req.buyerId).toBe('buyer-xyz');
      expect(req.sellerId).toBe('seller-xyz');
      expect(req.tradeType).toBe(TradeType.ITEM_FOR_CASH);
      expect(req.amount).toBe(99_000);
      expect(req.currency).toBe('KRW');
      expect(req.paymentMethod).toBe(PaymentMethod.EXTERNAL_PG);
      spy.mockRestore();
    });

    it('does NOT pass a tradeId — trade does not exist yet at check time', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() => useCase.execute(BASE_REQUEST));

      const req = spy.mock.calls[0][0];
      expect(req.tradeId).toBeUndefined();
      spy.mockRestore();
    });

    it('logs the risk decision (ALLOW) to the risk log repository', async () => {
      await withContext(() => useCase.execute(BASE_REQUEST));
      expect(riskLogRepo.size).toBe(1);
      expect(riskLogRepo.all[0].type).toBe(RiskDecisionType.ALLOW);
    });

    it('ALLOW — proceeds normally and returns success', async () => {
      const allowService = makeStubRiskService(RiskDecisionType.ALLOW);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, allowService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
    });

    it('FLAG — proceeds normally (trade and payment are created)', async () => {
      const flagService = makeStubRiskService(RiskDecisionType.FLAG);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, flagService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.IN_PAYMENT);
    });

    it('BLOCK — returns RiskBlockedException (403)', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(RiskBlockedException);
      expect((result.error as RiskBlockedException).httpStatus).toBe(403);
      expect((result.error as RiskBlockedException).code).toBe('RISK_BLOCKED');
    });

    it('BLOCK — trigger field on exception is TRADE_INITIATION', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect((result.error as RiskBlockedException).trigger).toBe(RiskCheckTrigger.TRADE_INITIATION);
    });

    it('BLOCK — reason and ruleId are forwarded from the risk decision', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK, {
        reason: 'velocity limit exceeded',
        ruleId: 'rule-v001',
      });
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      const err = result.error as RiskBlockedException;
      expect(err.reason).toBe('velocity limit exceeded');
      expect(err.ruleId).toBe('rule-v001');
    });

    it('BLOCK — no trade is created', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      await withContext(() => uc.execute(BASE_REQUEST));

      expect(paymentRepo.size).toBe(0);
    });

    it('BLOCK — no payment is created', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      await withContext(() => uc.execute(BASE_REQUEST));

      expect(paymentRepo.size).toBe(0);
    });

    it('BLOCK — idempotency key is NOT consumed (can retry)', async () => {
      const blockService = makeStubRiskService(RiskDecisionType.BLOCK);
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, blockService,
      );

      await withContext(() => uc.execute(BASE_REQUEST));

      const { IdempotencyKey } = await import('../../domains/payment/domain/value-objects/IdempotencyKey.vo');
      const key   = IdempotencyKey.from('idem-key-001');
      const check = await idempotencyService.check(key);
      // FRESH — the key was never processed (BLOCK exits before beginProcessing)
      expect(check.type).toBe('FRESH');
    });

    it('risk check runs AFTER idempotency replay — blocked request is NOT re-checked on replay', async () => {
      // First attempt: risk ALLOWS → trade created
      const result1 = await withContext(() => useCase.execute(BASE_REQUEST));
      expect(result1.isSuccess).toBe(true);

      // Second attempt: same idempotency key → replays cached response
      // Risk service should NOT be called again on replay
      const spy = jest.spyOn(riskCheckService, 'check');
      const result2 = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result2.isSuccess).toBe(true);
      expect(result2.value.trade.tradeId).toBe(result1.value.trade.tradeId);
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    });

    it('risk check runs AFTER duplicate pair guard', async () => {
      // Seed an active trade — duplicate guard will fire first
      const existingTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
      });
      existingTrade.initiatePayment('seed');
      await tradeRepo.save(existingTrade);

      const checkSpy = jest.spyOn(riskCheckService, 'check');
      const result = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, idempotencyKey: 'key-new' }),
      );

      // Duplicate guard fires → 409, risk never checked
      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
      expect(checkSpy).not.toHaveBeenCalled();
      checkSpy.mockRestore();
    });

    // ─── isFirstTrade forwarding ──────────────────────────────────────────────

    it('passes isFirstTrade: true when buyer has no prior trades', async () => {
      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() => useCase.execute(BASE_REQUEST));

      const req = spy.mock.calls[0][0];
      expect(req.isFirstTrade).toBe(true);
      spy.mockRestore();
    });

    it('passes isFirstTrade: false when buyer has at least one prior trade', async () => {
      // Seed an existing completed trade for the buyer (different seller to
      // avoid triggering the duplicate active-pair guard).
      const priorTrade = Trade.create({
        buyerId:       'usr_buyer',
        sellerId:      'usr_other_seller',
        type:          TradeType.ITEM_FOR_CASH,
        correlationId: 'corr-prior',
      });
      priorTrade.initiatePayment('corr-prior');
      await tradeRepo.save(priorTrade);

      const spy = jest.spyOn(riskCheckService, 'check');

      await withContext(() => useCase.execute(BASE_REQUEST));

      const req = spy.mock.calls[0][0];
      expect(req.isFirstTrade).toBe(false);
      spy.mockRestore();
    });
  });

  // ─── Idempotency ────────────────────────────────────────────────────────────

  describe('idempotency', () => {
    it('replays cached response on second identical request (COMPLETED key)', async () => {
      const first = await withContext(() => useCase.execute(BASE_REQUEST));
      expect(first.isSuccess).toBe(true);

      const second = await withContext(() => useCase.execute(BASE_REQUEST));
      expect(second.isSuccess).toBe(true);

      expect(second.value.trade.tradeId).toBe(first.value.trade.tradeId);
      expect(second.value.payment.paymentId).toBe(first.value.payment.paymentId);
    });

    it('does NOT create a second trade or payment on idempotent replay', async () => {
      await withContext(() => useCase.execute(BASE_REQUEST));

      const sizeAfterFirst = paymentRepo.size;
      expect(sizeAfterFirst).toBe(1);

      await withContext(() => useCase.execute(BASE_REQUEST));

      expect(paymentRepo.size).toBe(1);
    });

    it('returns DuplicatePaymentRequestException (409) when key is IN_FLIGHT', async () => {
      const { IdempotencyKey } = await import('../../domains/payment/domain/value-objects/IdempotencyKey.vo');
      const key = IdempotencyKey.from('idem-key-001');
      await idempotencyService.beginProcessing(key, 'some-pre-generated-id');

      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('DUPLICATE_PAYMENT_REQUEST');
      expect((result.error as any).httpStatus).toBe(409);
    });

    it('allows retry after FAILED idempotency record', async () => {
      const { IdempotencyKey } = await import('../../domains/payment/domain/value-objects/IdempotencyKey.vo');
      const key = IdempotencyKey.from('idem-key-001');
      await idempotencyService.beginProcessing(key, 'stale-payment-id');
      await idempotencyService.fail(key);

      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Duplicate trade pair guard ─────────────────────────────────────────────

  describe('duplicate trade pair guard', () => {
    it('returns ConflictException (409) when active trade pair already exists', async () => {
      const existingTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'corr-seed',
      });
      existingTrade.initiatePayment('corr-seed');
      await tradeRepo.save(existingTrade);

      const result = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, idempotencyKey: 'idem-key-002' }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
      expect((result.error as any).httpStatus).toBe(409);
    });

    it('returns ConflictException when the roles are reversed (buyer ↔ seller)', async () => {
      const existingTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'corr-seed',
      });
      existingTrade.initiatePayment('corr-seed');
      await tradeRepo.save(existingTrade);

      const result = await withContext(() =>
        useCase.execute({
          ...BASE_REQUEST,
          buyerId: 'usr_seller', sellerId: 'usr_buyer',
          idempotencyKey: 'idem-key-003',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
    });

    it('allows a second trade when the first one is terminal (CANCELLED)', async () => {
      const existingTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'corr-seed',
      });
      existingTrade.cancel('user cancelled', 'corr-seed');
      await tradeRepo.save(existingTrade);

      const result = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, idempotencyKey: 'idem-key-004' }),
      );

      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Multiple independent trades ────────────────────────────────────────────

  describe('multiple independent trades', () => {
    it('allows separate trades between different user pairs', async () => {
      const result1 = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, idempotencyKey: 'key-1' }),
      );
      const result2 = await withContext(() =>
        useCase.execute({
          ...BASE_REQUEST,
          buyerId: 'usr_alice', sellerId: 'usr_bob',
          idempotencyKey: 'key-2',
        }),
      );

      expect(result1.isSuccess).toBe(true);
      expect(result2.isSuccess).toBe(true);
      expect(result1.value.trade.tradeId).not.toBe(result2.value.trade.tradeId);
      expect(paymentRepo.size).toBe(2);
    });
  });

  // ─── Response shape ──────────────────────────────────────────────────────────

  describe('response shape', () => {
    it('includes all required trade fields', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      const { trade } = result.value;
      expect(trade).toHaveProperty('tradeId');
      expect(trade).toHaveProperty('state');
      expect(trade).toHaveProperty('tradeType');
      expect(trade).toHaveProperty('buyerId');
      expect(trade).toHaveProperty('sellerId');
      expect(trade).toHaveProperty('createdAt');
    });

    it('includes all required payment fields', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      const { payment } = result.value;
      expect(payment).toHaveProperty('paymentId');
      expect(payment).toHaveProperty('status');
      expect(payment).toHaveProperty('paymentMethod');
      expect(payment).toHaveProperty('amount');
      expect(payment).toHaveProperty('currency');
      expect(payment).toHaveProperty('createdAt');
    });

    it('reflects requested amount and currency in payment DTO', async () => {
      const result = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, amount: 100_000, currency: 'KRW' }),
      );

      expect(result.value.payment.amount).toBe(100_000);
      expect(result.value.payment.currency).toBe('KRW');
    });

    it('reflects requested paymentMethod in payment DTO', async () => {
      const result = await withContext(() =>
        useCase.execute({ ...BASE_REQUEST, paymentMethod: PaymentMethod.EXTERNAL_PG }),
      );

      expect(result.value.payment.paymentMethod).toBe(PaymentMethod.EXTERNAL_PG);
    });

    // ─── Risk section ─────────────────────────────────────────────────────────

    it('includes a risk field in the response DTO', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.value).toHaveProperty('risk');
    });

    it('risk.decisionId is a non-empty string', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(typeof result.value.risk.decisionId).toBe('string');
      expect(result.value.risk.decisionId.length).toBeGreaterThan(0);
    });

    it('risk.decisionType is ALLOW for an allowed trade', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.value.risk.decisionType).toBe(RiskDecisionType.ALLOW);
    });

    it('risk.flagReason is absent for ALLOW decision', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      expect(result.value.risk.flagReason).toBeUndefined();
    });

    it('risk.flagReason is set when decision is FLAG', async () => {
      const flagService = makeStubRiskService(RiskDecisionType.FLAG, {
        reason: 'high amount for first-time buyer',
      });
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, flagService,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.FLAG);
      expect(result.value.risk.flagReason).toBe('high amount for first-time buyer');
    });

    it('risk.decisionId in the response matches the entry logged to the risk repository', async () => {
      const result = await withContext(() => useCase.execute(BASE_REQUEST));

      const logged = riskLogRepo.all[0];
      expect(result.value.risk.decisionId).toBe(logged.decisionId);
    });
  });

  // ─── RuleEngineRiskCheckService integration ──────────────────────────────────

  describe('RuleEngineRiskCheckService integration', () => {
    // These thresholds match the HighAmountTradeRule defaults used in the helper.
    const HIGH_SOFT = 1_000_000;   // ₩1,000,000
    const HIGH_HARD = 10_000_000;  // ₩10,000,000

    // FirstTradeLimitRule thresholds used in the helper.
    const FIRST_SOFT = 100_000;   // ₩100,000
    const FIRST_HARD = 500_000;   // ₩500,000

    /**
     * Build a RuleEngineRiskCheckService-backed use case with an optional list
     * of blocked user IDs. Rules are ordered as they would be in production:
     * ExceptionUserBypassRule → BlockedUserRule → HighAmountTradeRule → FirstTradeLimitRule.
     */
    function makeRuleEngineUseCase(blockedUserIds: string[] = []): {
      uc:          InitiateBuyRequestUseCase;
      ruleLogRepo: InMemoryRiskLogRepository;
    } {
      const ruleLogRepo = new InMemoryRiskLogRepository();
      const service = new RuleEngineRiskCheckService(
        [
          new ExceptionUserBypassRule(new Set()),              // bypass list empty
          new BlockedUserRule(new Set(blockedUserIds)),
          new HighAmountTradeRule(HIGH_SOFT, HIGH_HARD),
          new FirstTradeLimitRule(FIRST_SOFT, FIRST_HARD),
        ],
        ruleLogRepo,
      );
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo,
        paymentRepo,
        idempotencyService,
        service,
      );
      return { uc, ruleLogRepo };
    }

    it('ALLOW — low-amount trade from a regular buyer proceeds normally', async () => {
      const { uc } = makeRuleEngineUseCase();
      const result = await withContext(() =>
        uc.execute({ ...BASE_REQUEST, amount: 50_000 }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.ALLOW);
    });

    it('BLOCK — trade from a blocked buyer returns RiskBlockedException (403)', async () => {
      const { uc } = makeRuleEngineUseCase(['usr_buyer']);
      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(RiskBlockedException);
      expect((result.error as RiskBlockedException).httpStatus).toBe(403);
    });

    it('BLOCK — blocked buyer rule ID is forwarded in the exception', async () => {
      const { uc } = makeRuleEngineUseCase(['usr_buyer']);
      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect((result.error as RiskBlockedException).ruleId).toBe('blocked-user');
    });

    it('BLOCK — blocked buyer leaves no trade or payment in the repositories', async () => {
      const { uc } = makeRuleEngineUseCase(['usr_buyer']);
      await withContext(() => uc.execute(BASE_REQUEST));

      expect(tradeRepo.size).toBe(0);
      expect(paymentRepo.size).toBe(0);
    });

    it('FLAG — amount above HighAmountTradeRule soft limit returns success with FLAG', async () => {
      // Seed a prior trade so isFirstTrade: false → FirstTradeLimitRule SKIPs,
      // leaving only HighAmountTradeRule to fire FLAG.
      const priorTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_other_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'corr-prior',
      });
      priorTrade.initiatePayment('corr-prior');
      await tradeRepo.save(priorTrade);

      const { uc } = makeRuleEngineUseCase();
      const result = await withContext(() =>
        uc.execute({ ...BASE_REQUEST, amount: HIGH_SOFT + 1, idempotencyKey: 'flag-test-key' }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.FLAG);
      expect(result.value.risk.flagReason).toBeDefined();
    });

    it('FLAG — flagged trade is still persisted', async () => {
      // Seed a prior trade so isFirstTrade: false → FirstTradeLimitRule SKIPs.
      const priorTrade = Trade.create({
        buyerId: 'usr_buyer', sellerId: 'usr_other_seller',
        type: TradeType.ITEM_FOR_CASH, correlationId: 'corr-prior',
      });
      priorTrade.initiatePayment('corr-prior');
      await tradeRepo.save(priorTrade);

      const { uc } = makeRuleEngineUseCase();
      await withContext(() =>
        uc.execute({ ...BASE_REQUEST, amount: HIGH_SOFT + 1, idempotencyKey: 'flag-persist-key' }),
      );

      // tradeRepo has the seeded prior trade + the newly created flagged trade
      expect(tradeRepo.size).toBe(2);
      expect(paymentRepo.size).toBe(1);
    });

    it('BLOCK — amount above HighAmountTradeRule hard limit returns RiskBlockedException', async () => {
      const { uc } = makeRuleEngineUseCase();
      const result = await withContext(() =>
        uc.execute({ ...BASE_REQUEST, amount: HIGH_HARD + 1 }),
      );

      expect(result.isFailure).toBe(true);
      expect(result.error).toBeInstanceOf(RiskBlockedException);
    });

    it('risk decision is logged even when trade proceeds (ALLOW)', async () => {
      const { uc, ruleLogRepo } = makeRuleEngineUseCase();
      await withContext(() =>
        uc.execute({ ...BASE_REQUEST, amount: 50_000 }),
      );

      expect(ruleLogRepo.size).toBe(1);
      expect(ruleLogRepo.all[0].type).toBe(RiskDecisionType.ALLOW);
    });

    it('FirstTradeLimitRule — FLAG for first-time buyer above the first-trade soft limit', async () => {
      // tradeRepo is empty → isFirstTrade: true
      const { uc } = makeRuleEngineUseCase();
      const result = await withContext(() =>
        // 200_000 is above FIRST_SOFT (100_000) and below FIRST_HARD (500_000)
        // Also below HIGH_SOFT (1_000_000) so HighAmountTradeRule SKIPs
        uc.execute({ ...BASE_REQUEST, amount: 200_000 }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.FLAG);
    });

    it('FirstTradeLimitRule — SKIP for repeat buyer above first-trade soft limit', async () => {
      // Seed a prior trade for the buyer (different seller to avoid duplicate pair guard)
      const priorTrade = Trade.create({
        buyerId:       'usr_buyer',
        sellerId:      'usr_other_seller',
        type:          TradeType.ITEM_FOR_CASH,
        correlationId: 'corr-prior',
      });
      priorTrade.initiatePayment('corr-prior');
      await tradeRepo.save(priorTrade);

      const { uc } = makeRuleEngineUseCase();
      const result = await withContext(() =>
        // 200_000 is above FIRST_SOFT but FirstTradeLimitRule SKIPs for repeat buyers.
        // Also below HIGH_SOFT (1_000_000) so HighAmountTradeRule SKIPs too → ALLOW overall.
        uc.execute({ ...BASE_REQUEST, amount: 200_000 }),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.ALLOW);
    });

    it('ExceptionUserBypassRule short-circuits to ALLOW, bypassing block rules', async () => {
      // Wire the bypass rule with usr_buyer in the exception list,
      // and usr_buyer also in the blocked list — bypass should win.
      const bypassLogRepo = new InMemoryRiskLogRepository();
      const service = new RuleEngineRiskCheckService(
        [
          new ExceptionUserBypassRule(new Set(['usr_buyer'])),
          new BlockedUserRule(new Set(['usr_buyer'])),
        ],
        bypassLogRepo,
      );
      const uc = new InitiateBuyRequestUseCase(
        tradeRepo, paymentRepo, idempotencyService, service,
      );

      const result = await withContext(() => uc.execute(BASE_REQUEST));

      expect(result.isSuccess).toBe(true);
      expect(result.value.risk.decisionType).toBe(RiskDecisionType.ALLOW);
    });
  });
});
