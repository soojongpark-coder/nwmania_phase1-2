import { AdminCancelTradeUseCase, AdminCancelTradeCommand } from './AdminCancelTradeUseCase';
import { InMemoryTradeRepository } from '../../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { Trade }      from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeState } from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }  from '../../../domains/trade/domain/enums/TradeType.enum';
import { NotFoundException } from '../../../shared/domain/exceptions/ApplicationException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CORR = 'corr-admin-cancel';

function makeTrade(overrides: { buyerId?: string; sellerId?: string } = {}): Trade {
  return Trade.create({
    buyerId:       overrides.buyerId  ?? 'buyer-1',
    sellerId:      overrides.sellerId ?? 'seller-1',
    type:          TradeType.ITEM_FOR_CASH,
    correlationId: 'seed',
  });
}

function makeCmd(tradeId: string, overrides: Partial<AdminCancelTradeCommand> = {}): AdminCancelTradeCommand {
  return {
    tradeId,
    reason:        'Admin-initiated cancellation',
    adminId:       'admin-007',
    correlationId: CORR,
    ...overrides,
  };
}

// Valid UUIDs that will never be seeded into the repository.
const GHOST_TRADE_ID_1 = 'aabbccdd-eeff-4011-8899-aabbccdd0001';
const GHOST_TRADE_ID_2 = 'aabbccdd-eeff-4011-8899-aabbccdd0002';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('AdminCancelTradeUseCase', () => {
  let repo:    InMemoryTradeRepository;
  let useCase: AdminCancelTradeUseCase;

  beforeEach(() => {
    repo    = new InMemoryTradeRepository();
    useCase = new AdminCancelTradeUseCase(repo);
  });

  // ─── Happy path: cancel from PENDING ────────────────────────────────────────

  describe('cancel from PENDING', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      repo.seed(trade);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct tradeId', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.tradeId).toBe(trade.id.value);
    });

    it('returns cancelledFromState = PENDING', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.cancelledFromState).toBe(TradeState.PENDING);
    });

    it('returns the reason supplied in the command', async () => {
      const result = await useCase.execute(
        makeCmd(trade.id.value, { reason: 'Fraud confirmed' }),
      );
      expect(result.value.reason).toBe('Fraud confirmed');
    });

    it('returns cancelledAt as a valid ISO 8601 string', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(() => new Date(result.value.cancelledAt)).not.toThrow();
      expect(result.value.cancelledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('persists the trade in CANCELLED state', async () => {
      await useCase.execute(makeCmd(trade.id.value));
      const persisted = await repo.findById(trade.id);
      expect(persisted?.state).toBe(TradeState.CANCELLED);
    });
  });

  // ─── Happy path: cancel from IN_PAYMENT ─────────────────────────────────────

  describe('cancel from IN_PAYMENT', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      trade.initiatePayment(CORR);
      repo.seed(trade);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns cancelledFromState = IN_PAYMENT', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.cancelledFromState).toBe(TradeState.IN_PAYMENT);
    });
  });

  // ─── Happy path: cancel from PAYMENT_FAILED ──────────────────────────────────

  describe('cancel from PAYMENT_FAILED', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      trade.initiatePayment(CORR);
      trade.markPaymentFailed(CORR);
      repo.seed(trade);
    });

    it('returns a success result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isSuccess).toBe(true);
    });

    it('returns cancelledFromState = PAYMENT_FAILED', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.value.cancelledFromState).toBe(TradeState.PAYMENT_FAILED);
    });
  });

  // ─── Domain guard: already CANCELLED ────────────────────────────────────────

  describe('cancel from CANCELLED (already terminal)', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      trade.cancel('first cancel', CORR);
      repo.seed(trade);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns a domain exception with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect((result.error as any).httpStatus).toBe(422);
    });

    it('does not overwrite the persisted CANCELLED state', async () => {
      await useCase.execute(makeCmd(trade.id.value));
      const persisted = await repo.findById(trade.id);
      expect(persisted?.state).toBe(TradeState.CANCELLED);
    });
  });

  // ─── Domain guard: COMPLETED terminal ────────────────────────────────────────

  describe('cancel from COMPLETED (already terminal)', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      trade.initiatePayment(CORR);
      trade.enterEscrow(CORR);
      trade.confirmDelivery(CORR);
      repo.seed(trade);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns a domain exception with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect((result.error as any).httpStatus).toBe(422);
    });
  });

  // ─── Domain guard: SUSPENDED ──────────────────────────────────────────────────

  describe('cancel from SUSPENDED (must resume first)', () => {
    let trade: Trade;

    beforeEach(async () => {
      trade = makeTrade();
      trade.initiatePayment(CORR);
      trade.suspend('risk-flag-1', CORR);
      repo.seed(trade);
    });

    it('returns a failure result', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(result.isFailure).toBe(true);
    });

    it('returns a domain exception with httpStatus 422', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect((result.error as any).httpStatus).toBe(422);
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
  });

  // ─── DTO shape ────────────────────────────────────────────────────────────────

  describe('result DTO shape', () => {
    let trade: Trade;

    beforeEach(() => {
      trade = makeTrade();
      repo.seed(trade);
    });

    it('DTO has all required fields', async () => {
      const result = await useCase.execute(
        makeCmd(trade.id.value, { reason: 'compliance review' }),
      );
      const dto = result.value;
      expect(dto).toHaveProperty('tradeId');
      expect(dto).toHaveProperty('cancelledFromState');
      expect(dto).toHaveProperty('reason');
      expect(dto).toHaveProperty('cancelledAt');
    });

    it('cancelledAt is a string, not a Date object', async () => {
      const result = await useCase.execute(makeCmd(trade.id.value));
      expect(typeof result.value.cancelledAt).toBe('string');
    });
  });
});
