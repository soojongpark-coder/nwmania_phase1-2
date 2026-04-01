import { AdminDisputeReadService }       from './AdminDisputeReadService';
import { InMemoryDisputeRepository }     from '../../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { InMemoryTradeRepository }       from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryTradeMessageRepository } from '../../../domains/trade/infrastructure/persistence/InMemoryTradeMessageRepository';
import { Dispute }                       from '../../../domains/dispute/domain/entities/Dispute.entity';
import { Trade }                         from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeMessage }                  from '../../../domains/trade/domain/entities/TradeMessage.entity';
import { DisputeState }                  from '../../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }                 from '../../../domains/dispute/domain/enums/DisputeReason.enum';
import { TradeType }                     from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                    from '../../../domains/trade/domain/enums/TradeState.enum';
import { MessageAuthorType }             from '../../../domains/trade/domain/enums/MessageAuthorType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR = 'seed';

async function seedTrade(repo: InMemoryTradeRepository): Promise<Trade> {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  trade.initiatePayment(CORR);
  trade.markPaymentFailed(CORR);
  trade.retryPayment(CORR);
  trade.enterEscrow(CORR);
  trade.raiseDispute('buyer', 'Issue', CORR);
  trade.pullDomainEvents();
  await repo.save(trade);
  return trade;
}

async function seedDispute(
  repo:    InMemoryDisputeRepository,
  tradeId: string,
  advance: 'RAISED' | 'UNDER_REVIEW' | 'RESOLVED' = 'RAISED',
): Promise<Dispute> {
  const dispute = Dispute.raise({
    tradeId,
    raisedByUserId: 'buyer',
    againstUserId:  'seller',
    reason:         DisputeReason.ITEM_NOT_DELIVERED,
    description:    'Item missing',
    correlationId:  CORR,
  });

  if (advance === 'UNDER_REVIEW' || advance === 'RESOLVED') {
    dispute.startReview('admin_1', CORR);
  }
  if (advance === 'RESOLVED') {
    dispute.resolveForBuyer('admin_1', 'Seller fault', CORR);
  }

  dispute.pullDomainEvents();
  await repo.save(dispute);
  return dispute;
}

async function seedMessages(
  repo:    InMemoryTradeMessageRepository,
  tradeId: string,
  count = 3,
): Promise<void> {
  for (let i = 0; i < count; i++) {
    const msg = TradeMessage.create({
      tradeId,
      authorId:          i % 2 === 0 ? 'buyer' : 'seller',
      authorType:        i % 2 === 0 ? MessageAuthorType.BUYER : MessageAuthorType.SELLER,
      content:           `Message ${i + 1}`,
      isDisputeEvidence: i === count - 1, // last message is evidence
    });
    await repo.append(msg);
  }
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let disputeRepo: InMemoryDisputeRepository;
let tradeRepo:   InMemoryTradeRepository;
let messageRepo: InMemoryTradeMessageRepository;
let service:     AdminDisputeReadService;

beforeEach(() => {
  disputeRepo = new InMemoryDisputeRepository();
  tradeRepo   = new InMemoryTradeRepository();
  messageRepo = new InMemoryTradeMessageRepository();
  service     = new AdminDisputeReadService(disputeRepo, tradeRepo, messageRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AdminDisputeReadService', () => {
  // ─── getDisputeById ───────────────────────────────────────────────────

  describe('getDisputeById()', () => {
    it('returns dispute DTO for existing dispute', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getDisputeById(dispute.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.disputeId).toBe(dispute.id.value);
      expect(result.value.tradeId).toBe(trade.id.value);
      expect(result.value.state).toBe(DisputeState.RAISED);
      expect(result.value.reason).toBe(DisputeReason.ITEM_NOT_DELIVERED);
      expect(result.value.raisedByUserId).toBe('buyer');
    });

    it('includes resolution when resolved', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'RESOLVED');

      const result = await service.getDisputeById(dispute.id.value);

      expect(result.value.state).toBe(DisputeState.RESOLVED_BUYER);
      expect(result.value.resolution).not.toBeNull();
      expect(result.value.resolution!.resolvedBy).toBe('admin_1');
      expect(result.value.resolution!.resolvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('returns NOT_FOUND for missing dispute', async () => {
      const result = await service.getDisputeById('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── getDisputesByTradeId ─────────────────────────────────────────────

  describe('getDisputesByTradeId()', () => {
    it('returns all disputes for a trade', async () => {
      const trade = await seedTrade(tradeRepo);
      await seedDispute(disputeRepo, trade.id.value);
      await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getDisputesByTradeId(trade.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value).toHaveLength(2);
    });

    it('returns empty array when no disputes exist', async () => {
      const result = await service.getDisputesByTradeId('nonexistent');
      expect(result.isSuccess).toBe(true);
      expect(result.value).toEqual([]);
    });
  });

  // ─── getDisputeTimeline ───────────────────────────────────────────────

  describe('getDisputeTimeline()', () => {
    it('returns timeline entries in order', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');

      const result = await service.getDisputeTimeline(dispute.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.disputeId).toBe(dispute.id.value);
      // DISPUTE_RAISED + REVIEW_STARTED = 2 entries
      expect(result.value.count).toBe(2);
      expect(result.value.entries[0].action).toBe('DISPUTE_RAISED');
      expect(result.value.entries[1].action).toBe('REVIEW_STARTED');
    });

    it('formats timestamps as ISO 8601', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getDisputeTimeline(dispute.id.value);

      expect(result.value.entries[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('returns NOT_FOUND for missing dispute', async () => {
      const result = await service.getDisputeTimeline('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(result.isFailure).toBe(true);
    });
  });

  // ─── getDisputeFullDetail ─────────────────────────────────────────────

  describe('getDisputeFullDetail()', () => {
    it('returns dispute + timeline + trade + messages', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value, 'UNDER_REVIEW');
      await seedMessages(messageRepo, trade.id.value, 3);

      const result = await service.getDisputeFullDetail(dispute.id.value);

      expect(result.isSuccess).toBe(true);
      const detail = result.value;

      // Dispute section
      expect(detail.dispute.disputeId).toBe(dispute.id.value);
      expect(detail.dispute.state).toBe(DisputeState.UNDER_REVIEW);

      // Timeline section
      expect(detail.timeline.count).toBe(2);

      // Trade section
      expect(detail.trade).not.toBeNull();
      expect(detail.trade!.tradeId).toBe(trade.id.value);
      expect(detail.trade!.state).toBe(TradeState.DISPUTED);

      // Messages section
      expect(detail.messages).not.toBeNull();
      expect(detail.messages!.totalMessages).toBe(3);
      expect(detail.messages!.evidenceCount).toBe(1);
    });

    it('returns trade as null when trade does not exist', async () => {
      // Create dispute with a tradeId that doesn't exist in tradeRepo.
      const dispute = Dispute.raise({
        tradeId:        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
        raisedByUserId: 'buyer',
        againstUserId:  'seller',
        reason:         DisputeReason.OTHER,
        description:    'Orphaned dispute',
        correlationId:  CORR,
      });
      dispute.pullDomainEvents();
      await disputeRepo.save(dispute);

      const result = await service.getDisputeFullDetail(dispute.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.trade).toBeNull();
      expect(result.value.messages).not.toBeNull();
      expect(result.value.messages!.totalMessages).toBe(0);
    });

    it('returns NOT_FOUND for missing dispute', async () => {
      const result = await service.getDisputeFullDetail('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(result.isFailure).toBe(true);
    });

    it('messages include dispute evidence flag', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);

      const evidenceMsg = TradeMessage.create({
        tradeId:           trade.id.value,
        authorId:          'buyer',
        authorType:        MessageAuthorType.BUYER,
        content:           'Here is my screenshot proof',
        isDisputeEvidence: true,
      });
      await messageRepo.append(evidenceMsg);

      const result = await service.getDisputeFullDetail(dispute.id.value);
      const evidence = result.value.messages!.messages.filter((m) => m.isDisputeEvidence);
      expect(evidence).toHaveLength(1);
      expect(evidence[0].content).toBe('Here is my screenshot proof');
    });
  });

  // ─── DTO shape ────────────────────────────────────────────────────────

  describe('DTO shape', () => {
    it('dispute DTO has ISO timestamps', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getDisputeById(dispute.id.value);

      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('trade DTO in full detail has ISO timestamps', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);

      const result = await service.getDisputeFullDetail(dispute.id.value);

      expect(result.value.trade!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('message entries have ISO timestamps', async () => {
      const trade   = await seedTrade(tradeRepo);
      const dispute = await seedDispute(disputeRepo, trade.id.value);
      await seedMessages(messageRepo, trade.id.value, 1);

      const result = await service.getDisputeFullDetail(dispute.id.value);

      expect(result.value.messages!.messages[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });
});
