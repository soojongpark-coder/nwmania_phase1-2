import { AddTradeMessageUseCase }           from './AddTradeMessageUseCase';
import { AddTradeMessageRequestDto }       from '../dtos/AddTradeMessageRequest.dto';
import { InMemoryTradeRepository }         from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryTradeMessageRepository }  from '../../domains/trade/infrastructure/persistence/InMemoryTradeMessageRepository';
import { Trade }                           from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                       from '../../domains/trade/domain/enums/TradeType.enum';
import { MessageAuthorType }               from '../../domains/trade/domain/enums/MessageAuthorType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const BUYER_ID  = 'usr_buyer';
const SELLER_ID = 'usr_seller';

async function seedTrade(repo: InMemoryTradeRepository): Promise<Trade> {
  const trade = Trade.create({
    buyerId:       BUYER_ID,
    sellerId:      SELLER_ID,
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });
  trade.pullDomainEvents();
  await repo.save(trade);
  return trade;
}

function makeRequest(tradeId: string, overrides: Partial<AddTradeMessageRequestDto> = {}): AddTradeMessageRequestDto {
  return {
    tradeId,
    authorId:          BUYER_ID,
    authorType:        MessageAuthorType.BUYER,
    content:           'Is this item still available?',
    isDisputeEvidence: false,
    ...overrides,
  };
}

// ─── Test setup ─────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let messageRepo: InMemoryTradeMessageRepository;
let useCase:     AddTradeMessageUseCase;

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  messageRepo = new InMemoryTradeMessageRepository();
  useCase     = new AddTradeMessageUseCase(tradeRepo, messageRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AddTradeMessageUseCase', () => {
  // ─── Happy path ───────────────────────────────────────────────────────

  describe('happy path', () => {
    it('adds a message from the buyer', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value));

      expect(result.isSuccess).toBe(true);
      expect(result.value.message.tradeId).toBe(trade.id.value);
      expect(result.value.message.authorId).toBe(BUYER_ID);
      expect(result.value.message.authorType).toBe(MessageAuthorType.BUYER);
      expect(result.value.message.content).toBe('Is this item still available?');
    });

    it('adds a message from the seller', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        authorId:   SELLER_ID,
        authorType: MessageAuthorType.SELLER,
        content:    'Yes, ready to trade.',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.message.authorId).toBe(SELLER_ID);
    });

    it('adds a message from an admin', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        authorId:   'admin_1',
        authorType: MessageAuthorType.ADMIN,
        content:    'Admin note: investigating dispute.',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.message.authorType).toBe(MessageAuthorType.ADMIN);
    });

    it('adds a system message', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        authorId:   'system',
        authorType: MessageAuthorType.SYSTEM,
        content:    'Trade will expire in 5 minutes.',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.message.authorType).toBe(MessageAuthorType.SYSTEM);
    });

    it('persists the message in the repository', async () => {
      const trade = await seedTrade(tradeRepo);
      await useCase.execute(makeRequest(trade.id.value));
      expect(messageRepo.size).toBe(1);
    });

    it('returns correct threadMessageCount', async () => {
      const trade = await seedTrade(tradeRepo);
      await useCase.execute(makeRequest(trade.id.value, { content: 'First' }));
      const result = await useCase.execute(makeRequest(trade.id.value, { content: 'Second' }));

      expect(result.value.threadMessageCount).toBe(2);
    });
  });

  // ─── Dispute evidence ─────────────────────────────────────────────────

  describe('dispute evidence', () => {
    it('flags a message as dispute evidence', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        isDisputeEvidence: true,
        content:           'Here is proof of delivery.',
      }));

      expect(result.value.message.isDisputeEvidence).toBe(true);
    });

    it('evidence messages are retrievable via repository', async () => {
      const trade = await seedTrade(tradeRepo);
      await useCase.execute(makeRequest(trade.id.value, { content: 'Normal message' }));
      await useCase.execute(makeRequest(trade.id.value, {
        content: 'Evidence screenshot',
        isDisputeEvidence: true,
      }));

      const evidence = await messageRepo.findDisputeEvidenceByTradeId(trade.id.value);
      expect(evidence).toHaveLength(1);
      expect(evidence[0].content).toBe('Evidence screenshot');
    });
  });

  // ─── Metadata ─────────────────────────────────────────────────────────

  describe('metadata', () => {
    it('stores optional metadata', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        metadata: { attachmentUrl: 'https://cdn.example.com/img.png', fileSize: 12345 },
      }));

      expect(result.value.message.metadata).toEqual({
        attachmentUrl: 'https://cdn.example.com/img.png',
        fileSize: 12345,
      });
    });
  });

  // ─── Trade not found ──────────────────────────────────────────────────

  describe('trade not found', () => {
    it('returns NOT_FOUND', async () => {
      const result = await useCase.execute(makeRequest(
        'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      ));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Non-participant ──────────────────────────────────────────────────

  describe('non-participant', () => {
    it('rejects buyer/seller type from a non-participant', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        authorId:   'usr_outsider',
        authorType: MessageAuthorType.BUYER,
      }));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('FORBIDDEN');
    });

    it('allows admin from non-participant', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value, {
        authorId:   'admin_external',
        authorType: MessageAuthorType.ADMIN,
      }));

      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Response shape ───────────────────────────────────────────────────

  describe('response shape', () => {
    it('includes ISO timestamp', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value));

      expect(result.value.message.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('includes messageId', async () => {
      const trade  = await seedTrade(tradeRepo);
      const result = await useCase.execute(makeRequest(trade.id.value));

      expect(result.value.message.messageId).toBeTruthy();
    });
  });
});
