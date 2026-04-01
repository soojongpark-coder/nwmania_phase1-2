import { OpenDisputeUseCase }         from './OpenDisputeUseCase';
import { OpenDisputeRequestDto }     from '../dtos/OpenDisputeRequest.dto';
import { InMemoryTradeRepository }   from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryDisputeRepository } from '../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { Trade }                     from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                 from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                from '../../domains/trade/domain/enums/TradeState.enum';
import { DisputeState }              from '../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }             from '../../domains/dispute/domain/enums/DisputeReason.enum';
import { RequestContext }            from '../../infrastructure/context/RequestContext';

// ─── Context helper ─────────────────────────────────────────────────────────

function withContext<T>(fn: () => Promise<T>): Promise<T> {
  return RequestContext.run(
    {
      requestId:     'req-dispute-test',
      correlationId: 'corr-dispute-test',
      method:        'POST',
      path:          '/api/v1/disputes',
      startedAt:     BigInt(Date.now()),
    },
    fn,
  );
}

// ─── Seed helpers ───────────────────────────────────────────────────────────

const BUYER_ID  = 'usr_buyer';
const SELLER_ID = 'usr_seller';

async function seedTradeInState(
  tradeRepo:   InMemoryTradeRepository,
  targetState: TradeState,
): Promise<Trade> {
  const trade = Trade.create({
    buyerId:       BUYER_ID,
    sellerId:      SELLER_ID,
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });

  trade.initiatePayment('seed');

  if (targetState === TradeState.IN_PAYMENT) {
    await tradeRepo.save(trade);
    return trade;
  }

  trade.markPaymentFailed('seed');
  trade.retryPayment('seed');
  trade.enterEscrow('seed');

  if (targetState === TradeState.IN_ESCROW) {
    await tradeRepo.save(trade);
    return trade;
  }

  if (targetState === TradeState.WAITING_SELLER) {
    trade.requestSellerConfirmation('seed');
    await tradeRepo.save(trade);
    return trade;
  }

  if (targetState === TradeState.COMPLETED) {
    trade.confirmDelivery('seed');
    await tradeRepo.save(trade);
    return trade;
  }

  throw new Error(`seedTradeInState: unsupported state ${targetState}`);
}

function makeRequest(trade: Trade, overrides: Partial<OpenDisputeRequestDto> = {}): OpenDisputeRequestDto {
  return {
    tradeId:        trade.id.value,
    raisedByUserId: BUYER_ID,
    reason:         DisputeReason.ITEM_NOT_DELIVERED,
    description:    'I paid but did not receive the item.',
    ...overrides,
  };
}

// ─── Test setup ─────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let disputeRepo: InMemoryDisputeRepository;
let useCase:     OpenDisputeUseCase;

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  disputeRepo = new InMemoryDisputeRepository();
  useCase     = new OpenDisputeUseCase(tradeRepo, disputeRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('OpenDisputeUseCase', () => {
  // ─── Happy path — IN_ESCROW ────────────────────────────────────────────

  describe('happy path — IN_ESCROW', () => {
    it('creates a dispute and transitions trade to DISPUTED', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.state).toBe(DisputeState.RAISED);
      expect(result.value.dispute.tradeId).toBe(trade.id.value);
      expect(result.value.dispute.raisedByUserId).toBe(BUYER_ID);
      expect(result.value.dispute.againstUserId).toBe(SELLER_ID);
      expect(result.value.dispute.reason).toBe(DisputeReason.ITEM_NOT_DELIVERED);
      expect(result.value.trade.state).toBe(TradeState.DISPUTED);
    });

    it('persists the dispute in the repository', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      await withContext(() => useCase.execute(makeRequest(trade)));

      expect(disputeRepo.size).toBe(1);
    });

    it('persists the trade as DISPUTED', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      await withContext(() => useCase.execute(makeRequest(trade)));

      const reloaded = await tradeRepo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.DISPUTED);
    });

    it('returns pending events from both aggregates', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      // TradeDisputed + DisputeRaised
      expect(result.value.pendingEvents.length).toBeGreaterThanOrEqual(2);
    });
  });

  // ─── Happy path — WAITING_SELLER ──────────────────────────────────────

  describe('happy path — WAITING_SELLER', () => {
    it('allows dispute from WAITING_SELLER state', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.WAITING_SELLER);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade.state).toBe(TradeState.DISPUTED);
    });
  });

  // ─── Seller raises dispute ────────────────────────────────────────────

  describe('seller raises dispute', () => {
    it('allows seller to raise dispute against buyer', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute(makeRequest(trade, {
          raisedByUserId: SELLER_ID,
        })),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.raisedByUserId).toBe(SELLER_ID);
      expect(result.value.dispute.againstUserId).toBe(BUYER_ID);
    });
  });

  // ─── Trade not found ──────────────────────────────────────────────────

  describe('trade not found', () => {
    it('returns NOT_FOUND error', async () => {
      const result = await withContext(() =>
        useCase.execute({
          tradeId:        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          raisedByUserId: BUYER_ID,
          reason:         DisputeReason.ITEM_NOT_DELIVERED,
          description:    'Missing trade',
        }),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Invalid trade state ──────────────────────────────────────────────

  describe('invalid trade state', () => {
    it('rejects dispute on IN_PAYMENT trade', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_PAYMENT);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
    });

    it('rejects dispute on COMPLETED trade', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.COMPLETED);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
    });
  });

  // ─── Non-participant ──────────────────────────────────────────────────

  describe('non-participant', () => {
    it('rejects dispute from a user not involved in the trade', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute(makeRequest(trade, {
          raisedByUserId: 'usr_outsider',
        })),
      );

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('FORBIDDEN');
    });
  });

  // ─── Duplicate dispute ────────────────────────────────────────────────

  describe('duplicate dispute', () => {
    it('rejects when an active dispute already exists for the trade', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      // First dispute succeeds.
      await withContext(() => useCase.execute(makeRequest(trade)));

      // Second attempt on the same trade fails.
      // Need a new trade in IN_ESCROW since the first one is now DISPUTED.
      // Instead, we can just call existsActiveForTrade directly.
      // Let's seed another trade and manually add a dispute for it.
      const trade2 = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);
      // Open first dispute.
      await withContext(() => useCase.execute(makeRequest(trade2)));

      // The trade is now DISPUTED — try again on the same trade.
      // The state check will fail first (DISPUTED is not IN_ESCROW).
      // To test the duplicate check specifically, we need the dispute repo
      // to have an active dispute for a trade that's somehow still IN_ESCROW.
      // This can happen if the trade was not transitioned (bug) or if we
      // test the guard independently.

      // Test: directly seed an active dispute then try to open another.
      const trade3 = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);
      // Manually save a dispute for this trade without transitioning the trade.
      const { Dispute } = await import('../../domains/dispute/domain/entities/Dispute.entity');
      const existingDispute = Dispute.raise({
        tradeId:        trade3.id.value,
        raisedByUserId: BUYER_ID,
        againstUserId:  SELLER_ID,
        reason:         DisputeReason.OTHER,
        description:    'Earlier dispute',
        correlationId:  'seed',
      });
      await disputeRepo.save(existingDispute);

      const result = await withContext(() => useCase.execute(makeRequest(trade3)));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('CONFLICT');
      expect(result.error.message).toContain('active dispute already exists');
    });
  });

  // ─── Response DTO shape ───────────────────────────────────────────────

  describe('response DTO shape', () => {
    it('includes dispute and trade sections with ISO timestamps', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      expect(result.value.dispute.disputeId).toBeTruthy();
      expect(result.value.dispute.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(result.value.trade.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('does not leak domain entities', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() => useCase.execute(makeRequest(trade)));

      const dto = result.value as unknown as Record<string, unknown>;
      expect(dto['_state']).toBeUndefined();
      expect(dto['_timeline']).toBeUndefined();
    });
  });

  // ─── Different dispute reasons ────────────────────────────────────────

  describe('different dispute reasons', () => {
    it('accepts ACCOUNT_ACCESS_ISSUE reason', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute(makeRequest(trade, {
          reason: DisputeReason.ACCOUNT_ACCESS_ISSUE,
        })),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.reason).toBe(DisputeReason.ACCOUNT_ACCESS_ISSUE);
    });

    it('accepts UNAUTHORIZED_TRANSACTION reason', async () => {
      const trade = await seedTradeInState(tradeRepo, TradeState.IN_ESCROW);

      const result = await withContext(() =>
        useCase.execute(makeRequest(trade, {
          reason: DisputeReason.UNAUTHORIZED_TRANSACTION,
        })),
      );

      expect(result.isSuccess).toBe(true);
      expect(result.value.dispute.reason).toBe(DisputeReason.UNAUTHORIZED_TRANSACTION);
    });
  });
});
