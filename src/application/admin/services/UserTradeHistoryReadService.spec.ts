import { UserTradeHistoryReadService }         from './UserTradeHistoryReadService';
import { InMemoryTradeRepository }             from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository }    from '../../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryRiskDecisionLogRepository }   from '../../../domains/risk/infrastructure/persistence/InMemoryRiskDecisionLogRepository';
import { InMemoryDisputeRepository }           from '../../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { Trade }                               from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                           from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                          from '../../../domains/trade/domain/enums/TradeState.enum';
import { Dispute }                             from '../../../domains/dispute/domain/entities/Dispute.entity';
import { DisputeReason }                       from '../../../domains/dispute/domain/enums/DisputeReason.enum';
import { createRiskDecisionLog }               from '../../../domains/risk/domain/model/RiskDecisionLog';
import { RiskCheckTrigger }                    from '../../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskLevel }                           from '../../../domains/risk/domain/enums/RiskLevel.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR    = 'seed';
const USER_ID = 'usr_test';

async function seedTrade(
  repo:     InMemoryTradeRepository,
  buyerId:  string,
  sellerId: string,
  state:    'PENDING' | 'IN_ESCROW' | 'COMPLETED' | 'DISPUTED' = 'PENDING',
): Promise<Trade> {
  const trade = Trade.create({
    buyerId, sellerId,
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });

  if (state !== 'PENDING') {
    trade.initiatePayment(CORR);
    trade.markPaymentFailed(CORR);
    trade.retryPayment(CORR);
    trade.enterEscrow(CORR);
  }
  if (state === 'COMPLETED') {
    trade.confirmDelivery(CORR);
  }
  if (state === 'DISPUTED') {
    trade.raiseDispute(buyerId, 'Issue', CORR);
  }

  trade.pullDomainEvents();
  await repo.save(trade);
  return trade;
}

async function seedRiskLog(
  repo:    InMemoryRiskDecisionLogRepository,
  tradeId: string,
  score = 20,
): Promise<void> {
  const log = createRiskDecisionLog({
    correlationId: CORR,
    tradeId,
    buyerId:  USER_ID,
    sellerId: 'other',
    trigger:  RiskCheckTrigger.TRADE_INITIATION,
    score,
    level:    score >= 60 ? RiskLevel.HIGH : RiskLevel.LOW,
    contributions: [{
      ruleId: 'test-rule', description: 'test', points: score,
      outcome: 'FLAG', reason: 'test flag',
    }],
  });
  await repo.save(log);
}

async function seedDispute(
  disputeRepo: InMemoryDisputeRepository,
  tradeId:     string,
): Promise<void> {
  const dispute = Dispute.raise({
    tradeId, raisedByUserId: USER_ID, againstUserId: 'other',
    reason: DisputeReason.ITEM_NOT_DELIVERED, description: 'Missing',
    correlationId: CORR,
  });
  dispute.pullDomainEvents();
  await disputeRepo.save(dispute);
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let paymentRepo: InMemoryPaymentRequestRepository;
let riskLogRepo: InMemoryRiskDecisionLogRepository;
let disputeRepo: InMemoryDisputeRepository;
let service:     UserTradeHistoryReadService;

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  paymentRepo = new InMemoryPaymentRequestRepository();
  riskLogRepo = new InMemoryRiskDecisionLogRepository();
  disputeRepo = new InMemoryDisputeRepository();
  service     = new UserTradeHistoryReadService(tradeRepo, paymentRepo, riskLogRepo, disputeRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('UserTradeHistoryReadService', () => {
  // ─── Basic history ────────────────────────────────────────────────────

  describe('basic trade history', () => {
    it('returns trades where user is buyer', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');
      await seedTrade(tradeRepo, USER_ID, 'seller_2');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.isSuccess).toBe(true);
      expect(result.value.totalCount).toBe(2);
      expect(result.value.asBuyer).toBe(2);
      expect(result.value.asSeller).toBe(0);
    });

    it('returns trades where user is seller', async () => {
      await seedTrade(tradeRepo, 'buyer_1', USER_ID);

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.totalCount).toBe(1);
      expect(result.value.asBuyer).toBe(0);
      expect(result.value.asSeller).toBe(1);
      expect(result.value.trades[0].userRole).toBe('SELLER');
    });

    it('combines buyer and seller trades', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');
      await seedTrade(tradeRepo, 'buyer_1', USER_ID);

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.totalCount).toBe(2);
      expect(result.value.asBuyer).toBe(1);
      expect(result.value.asSeller).toBe(1);
    });

    it('returns empty for user with no trades', async () => {
      const result = await service.getTradeHistory('nobody');

      expect(result.isSuccess).toBe(true);
      expect(result.value.totalCount).toBe(0);
      expect(result.value.trades).toEqual([]);
    });
  });

  // ─── Trade state ──────────────────────────────────────────────────────

  describe('trade state', () => {
    it('includes trade state and isTerminal', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1', 'COMPLETED');

      const result = await service.getTradeHistory(USER_ID);
      const entry  = result.value.trades[0];

      expect(entry.state).toBe(TradeState.COMPLETED);
      expect(entry.isTerminal).toBe(true);
    });

    it('counts active (non-terminal) trades', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1', 'PENDING');
      await seedTrade(tradeRepo, USER_ID, 'seller_2', 'IN_ESCROW');
      await seedTrade(tradeRepo, USER_ID, 'seller_3', 'COMPLETED');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.activeCount).toBe(2);
    });
  });

  // ─── Risk markers ─────────────────────────────────────────────────────

  describe('risk markers', () => {
    it('includes risk decision logs for a trade', async () => {
      const trade = await seedTrade(tradeRepo, USER_ID, 'seller_1');
      await seedRiskLog(riskLogRepo, trade.id.value, 35);

      const result = await service.getTradeHistory(USER_ID);
      const entry  = result.value.trades[0];

      expect(entry.riskMarkers).toHaveLength(1);
      expect(entry.riskMarkers[0].score).toBe(35);
      expect(entry.riskMarkers[0].reason).toBe('test flag');
    });

    it('returns empty riskMarkers when no risk logs exist', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.trades[0].riskMarkers).toEqual([]);
    });
  });

  // ─── Dispute enrichment ───────────────────────────────────────────────

  describe('dispute enrichment', () => {
    it('marks trades with active disputes', async () => {
      const trade = await seedTrade(tradeRepo, USER_ID, 'seller_1', 'DISPUTED');
      await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.trades[0].hasDispute).toBe(true);
      expect(result.value.disputeCount).toBe(1);
    });

    it('marks hasDispute false when no dispute exists', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1', 'IN_ESCROW');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.trades[0].hasDispute).toBe(false);
    });
  });

  // ─── Payment enrichment ───────────────────────────────────────────────

  describe('payment enrichment', () => {
    it('returns null payment when no payment exists for trade', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.trades[0].payment).toBeNull();
    });
  });

  // ─── DTO shape ────────────────────────────────────────────────────────

  describe('DTO shape', () => {
    it('includes ISO timestamps', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');

      const result = await service.getTradeHistory(USER_ID);
      const entry  = result.value.trades[0];

      expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(entry.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('includes userId in the response', async () => {
      const result = await service.getTradeHistory(USER_ID);
      expect(result.value.userId).toBe(USER_ID);
    });

    it('includes tradeType', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');

      const result = await service.getTradeHistory(USER_ID);

      expect(result.value.trades[0].tradeType).toBe(TradeType.ITEM_FOR_CASH);
    });

    it('includes buyer and seller IDs', async () => {
      await seedTrade(tradeRepo, USER_ID, 'seller_1');

      const result = await service.getTradeHistory(USER_ID);
      const entry  = result.value.trades[0];

      expect(entry.buyerId).toBe(USER_ID);
      expect(entry.sellerId).toBe('seller_1');
    });
  });

  // ─── Ordering ─────────────────────────────────────────────────────────

  describe('ordering', () => {
    it('returns trades ordered by createdAt DESC (most recent first)', async () => {
      // Seed trades with forced distinct createdAt via snapshot manipulation.
      const now = Date.now();

      const t1 = Trade.create({
        buyerId: USER_ID, sellerId: 'seller_1',
        type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
      });
      t1.pullDomainEvents();
      const snap1 = { ...t1.toSnapshot(), createdAt: new Date(now - 2000) };
      tradeRepo._store.set(snap1.id, { ...snap1, version: 1 } as any);

      const t2 = Trade.create({
        buyerId: USER_ID, sellerId: 'seller_2',
        type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
      });
      t2.pullDomainEvents();
      const snap2 = { ...t2.toSnapshot(), createdAt: new Date(now) };
      tradeRepo._store.set(snap2.id, { ...snap2, version: 1 } as any);

      const result = await service.getTradeHistory(USER_ID);

      // Newest first.
      expect(result.value.trades[0].tradeId).toBe(t2.id.value);
      expect(result.value.trades[1].tradeId).toBe(t1.id.value);
    });
  });
});
