import { AdminAddTradeMemoUseCase, AdminAddTradeMemoCommand } from './AdminAddTradeMemoUseCase';
import { InMemoryTradeRepository } from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { Trade }      from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeType }  from '../../../domains/trade/domain/enums/TradeType.enum';
import { TradeMemo, ITradeMemoRepository, TradeMemoSnapshot } from '../memo/TradeMemo';
import { NotFoundException }   from '../../../shared/domain/exceptions/ApplicationException';
import { ValidationException } from '../../../shared/domain/exceptions/ApplicationException';

// ─── In-memory TradeMemo repository ──────────────────────────────────────────

class InMemoryTradeMemoRepository implements ITradeMemoRepository {
  private readonly _store = new Map<string, TradeMemoSnapshot>();

  async save(memo: TradeMemo): Promise<void> {
    this._store.set(memo.memoId, memo.toSnapshot());
  }

  async findByTradeId(tradeId: string): Promise<TradeMemo[]> {
    return [...this._store.values()]
      .filter((s) => s.tradeId === tradeId)
      .map(TradeMemo.reconstitute);
  }

  get size(): number {
    return this._store.size;
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CORR = 'corr-admin-memo';

function makeTrade(): Trade {
  return Trade.create({
    buyerId:       'buyer-1',
    sellerId:      'seller-1',
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });
}

function makeCmd(
  tradeId: string,
  overrides: Partial<AdminAddTradeMemoCommand> = {},
): AdminAddTradeMemoCommand {
  return {
    tradeId,
    adminId:       'admin-007',
    content:       'Flagged for compliance review.',
    correlationId: CORR,
    ...overrides,
  };
}

// Valid UUIDs that will never be seeded into the repository.
const GHOST_TRADE_ID_1 = 'ffaabbcc-ddee-4011-8899-ffaabbcc0001';
const GHOST_TRADE_ID_2 = 'ffaabbcc-ddee-4011-8899-ffaabbcc0002';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AdminAddTradeMemoUseCase', () => {
  let tradeRepo: InMemoryTradeRepository;
  let memoRepo:  InMemoryTradeMemoRepository;
  let useCase:   AdminAddTradeMemoUseCase;

  beforeEach(() => {
    tradeRepo = new InMemoryTradeRepository();
    memoRepo  = new InMemoryTradeMemoRepository();
    useCase   = new AdminAddTradeMemoUseCase(tradeRepo, memoRepo);
  });

  // ─── Happy path ──────────────────────────────────────────────────────────────

  describe('successful memo creation', () => {
    let trade: Trade;

    beforeEach(() => {
      trade = makeTrade();
      tradeRepo.seed(trade);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns a non-empty memoId', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.memoId).toBeTruthy();
      expect(typeof result.value.memoId).toBe('string');
    });

    it('returns the correct tradeId', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('returns the authorId from the command adminId', async () => {
      const result = await useCase.execute(
        makeCmd(trade.id.value, { adminId: 'admin-123' }),
      );
      expect(result.value.authorId).toBe('admin-123');
    });

    it('returns the trimmed content', async () => {
      const result = await useCase.execute(
        makeCmd(trade.id.value, { content: '  Important note.  ' }),
      );
      expect(result.value.content).toBe('Important note.');
    });

    it('returns createdAt as a valid ISO 8601 string', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(() => new Date(result.value.createdAt)).not.toThrow();
      expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('createdAt is a string, not a Date object', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(typeof result.value.createdAt).toBe('string');
    });

    it('persists the memo in the repository', async () => {
      await useCase.execute(makeCmd(trade.id.value));
      expect(memoRepo.size).toBe(1);
    });

    it('persisted memo is retrievable by tradeId', async () => {
      await useCase.execute(makeCmd(trade.id.value, { content: 'Hello memo' }));
      const memos = await memoRepo.findByTradeId(trade.id.value);
      expect(memos).toHaveLength(1);
      expect(memos[0].content).toBe('Hello memo');
    });

    it('multiple memos can be added to the same trade', async () => {
      await useCase.execute(makeCmd(trade.id.value, { content: 'Memo one' }));
      await useCase.execute(makeCmd(trade.id.value, { content: 'Memo two' }));
      const memos = await memoRepo.findByTradeId(trade.id.value);
      expect(memos).toHaveLength(2);
    });

    it('each memo gets a unique memoId', async () => {
      const r1 = await useCase.execute(makeCmd(trade.id.value, { content: 'A' }));
      const r2 = await useCase.execute(makeCmd(trade.id.value, { content: 'B' }));
      expect(r1.value.memoId).not.toBe(r2.value.memoId);
    });
  });

  // ─── Memo on terminal trade ───────────────────────────────────────────────────

  describe('memo on a terminal (CANCELLED) trade', () => {
    it('succeeds — memos are allowed on trades in any state', async () => {
      const trade = makeTrade();
      trade.cancel('cancelled', CORR);
      tradeRepo.seed(trade);

      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });
  });

  describe('memo on a terminal (COMPLETED) trade', () => {
    it('succeeds — memos are allowed on trades in any state', async () => {
      const trade = makeTrade();
      trade.initiatePayment(CORR);
      trade.enterEscrow(CORR);
      trade.confirmDelivery(CORR);
      tradeRepo.seed(trade);

      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Validation: empty content ────────────────────────────────────────────────

  describe('empty content', () => {
    let trade: Trade;

    beforeEach(() => {
      trade = makeTrade();
      tradeRepo.seed(trade);
    });

    it('returns a failure result for empty string', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value, { content: '' }));
      expect(result.isFailure).toBe(true);
    });

    it('returns ValidationException for empty string', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value, { content: '' }));
      expect(result.error).toBeInstanceOf(ValidationException);
    });

    it('returns httpStatus 400', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value, { content: '' }));
      expect((result.error as ValidationException).httpStatus).toBe(400);
    });

    it('returns a failure result for whitespace-only string', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value, { content: '   ' }));
      expect(result.isFailure).toBe(true);
    });

    it('does not persist a memo for empty content', async () => {
      await useCase.execute(makeCmd(trade.id.value, { content: '' }));
      expect(memoRepo.size).toBe(0);
    });
  });

  // ─── Validation: content too long ────────────────────────────────────────────

  describe('content exceeds 2000 characters', () => {
    let trade: Trade;

    beforeEach(() => {
      trade = makeTrade();
      tradeRepo.seed(trade);
    });

    it('returns a failure result', async () => {
      const longContent = 'x'.repeat(2_001);
      const result = await useCase.execute(makeCmd(trade.id.value, { content: longContent }));
      expect(result.isFailure).toBe(true);
    });

    it('returns ValidationException', async () => {
      const longContent = 'x'.repeat(2_001);
      const result = await useCase.execute(makeCmd(trade.id.value, { content: longContent }));
      expect(result.error).toBeInstanceOf(ValidationException);
    });

    it('accepts content of exactly 2000 characters', async () => {
      const exactContent = 'x'.repeat(2_000);
      const result = await useCase.execute(makeCmd(trade.id.value, { content: exactContent }));
      expect(result.isSuccess).toBe(true);
    });
  });

  // ─── Not found ────────────────────────────────────────────────────────────────

  describe('trade not found', () => {
    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(GHOST_TRADE_ID_1));
      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException', async () => {
      const result = await useCase.execute(makeCmd(GHOST_TRADE_ID_1));
      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await useCase.execute(makeCmd(GHOST_TRADE_ID_1));
      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the tradeId in the error message', async () => {
      const result = await useCase.execute(makeCmd(GHOST_TRADE_ID_2));
      expect(result.error.message).toContain(GHOST_TRADE_ID_2);
    });

    it('does not persist a memo when the trade does not exist', async () => {
      await useCase.execute(makeCmd(GHOST_TRADE_ID_1));
      expect(memoRepo.size).toBe(0);
    });
  });
});
