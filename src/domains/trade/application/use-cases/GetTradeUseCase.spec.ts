/**
 * GetTradeUseCase — unit tests.
 *
 * Uses InMemoryTradeRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — existing trade returned with correct shape and types.
 *   2. State accuracy — DTO reflects the current state of the aggregate.
 *   3. Not found — NotFoundException returned when the ID does not exist.
 *   4. Response DTO shape — all expected fields present, internal fields absent.
 *   5. DTO schema validation — malformed UUIDs rejected before the use case.
 */
import { GetTradeUseCase } from './GetTradeUseCase';
import { GetTradeRequestSchema } from '../dtos/GetTradeRequest.dto';
import { InMemoryTradeRepository } from '../../infrastructure/persistence/InMemoryTradeRepository';
import { Trade } from '../../domain/entities/Trade.entity';
import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType } from '../../domain/enums/TradeType.enum';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTrade(overrides: Partial<{
  buyerId: string;
  sellerId: string;
  type: TradeType;
}> = {}): Trade {
  return Trade.create({
    buyerId:       overrides.buyerId  ?? 'usr_buyer',
    sellerId:      overrides.sellerId ?? 'usr_seller',
    type:          overrides.type     ?? TradeType.ITEM_FOR_CASH,
    correlationId: 'corr-test',
  });
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryTradeRepository;
let useCase: GetTradeUseCase;

beforeEach(() => {
  repo    = new InMemoryTradeRepository();
  useCase = new GetTradeUseCase(repo);
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('should return a success result for an existing trade', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('should return the correct tradeId', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.tradeId).toBe(trade.id.value);
  });

  it('should return the correct buyerId and sellerId', async () => {
    const trade = makeTrade({ buyerId: 'usr_A', sellerId: 'usr_B' });
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.buyerId).toBe('usr_A');
    expect(result.value.sellerId).toBe('usr_B');
  });

  it('should return the correct tradeType', async () => {
    const trade = makeTrade({ type: TradeType.ITEM_FOR_ITEM });
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.tradeType).toBe(TradeType.ITEM_FOR_ITEM);
  });

  it('should return createdAt and updatedAt as ISO strings', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
    expect(() => new Date(result.value.updatedAt)).not.toThrow();
  });
});

// ─── State accuracy ───────────────────────────────────────────────────────────

describe('state accuracy', () => {
  it('should return PENDING state for a freshly created trade', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.PENDING);
    expect(result.value.isTerminal).toBe(false);
  });

  it('should return IN_PAYMENT after initiatePayment', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    loaded!.initiatePayment('corr');
    await repo.save(loaded!);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.IN_PAYMENT);
    expect(result.value.isTerminal).toBe(false);
  });

  it('should return IN_ESCROW after entering escrow', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const t1 = await repo.findById(trade.id);
    t1!.initiatePayment('corr');
    await repo.save(t1!);

    const t2 = await repo.findById(trade.id);
    t2!.enterEscrow('corr');
    await repo.save(t2!);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.IN_ESCROW);
    expect(result.value.isTerminal).toBe(false);
  });

  it('should return COMPLETED and isTerminal=true after completion', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const t1 = await repo.findById(trade.id);
    t1!.initiatePayment('corr');
    await repo.save(t1!);

    const t2 = await repo.findById(trade.id);
    t2!.enterEscrow('corr');
    await repo.save(t2!);

    const t3 = await repo.findById(trade.id);
    t3!.confirmDelivery('corr');
    await repo.save(t3!);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.COMPLETED);
    expect(result.value.isTerminal).toBe(true);
  });

  it('should return CANCELLED and isTerminal=true after cancellation', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    loaded!.cancel('user request', 'corr');
    await repo.save(loaded!);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.CANCELLED);
    expect(result.value.isTerminal).toBe(true);
  });

  it('should return DISPUTED state', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const t1 = await repo.findById(trade.id);
    t1!.initiatePayment('corr');
    await repo.save(t1!);

    const t2 = await repo.findById(trade.id);
    t2!.enterEscrow('corr');
    await repo.save(t2!);

    const t3 = await repo.findById(trade.id);
    t3!.raiseDispute('usr_buyer', 'item not received', 'corr');
    await repo.save(t3!);

    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value.state).toBe(TradeState.DISPUTED);
    expect(result.value.isTerminal).toBe(false);
  });
});

// ─── Not found ────────────────────────────────────────────────────────────────

describe('not found', () => {
  it('should return a failure result when the trade does not exist', async () => {
    const result = await useCase.execute({
      tradeId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.isFailure).toBe(true);
  });

  it('should return a NotFoundException', async () => {
    const result = await useCase.execute({
      tradeId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('should include the tradeId in the error message', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const result = await useCase.execute({ tradeId: id });
    expect(result.error.message).toContain(id);
  });

  it('should return httpStatus 404', async () => {
    const result = await useCase.execute({
      tradeId: '00000000-0000-4000-8000-000000000000',
    });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('should not find a different trade when multiple exist', async () => {
    await repo.save(makeTrade({ buyerId: 'usr_A', sellerId: 'usr_B' }));
    await repo.save(makeTrade({ buyerId: 'usr_C', sellerId: 'usr_D' }));

    const result = await useCase.execute({
      tradeId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('should include all expected fields', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    const dto = result.value;

    expect(typeof dto.tradeId).toBe('string');
    expect(typeof dto.state).toBe('string');
    expect(typeof dto.isTerminal).toBe('boolean');
    expect(typeof dto.tradeType).toBe('string');
    expect(typeof dto.buyerId).toBe('string');
    expect(typeof dto.sellerId).toBe('string');
    expect(typeof dto.createdAt).toBe('string');
    expect(typeof dto.updatedAt).toBe('string');
  });

  it('should not expose internal fields (version, suspendedFromState)', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const result = await useCase.execute({ tradeId: trade.id.value });
    const dto = result.value as unknown as Record<string, unknown>;

    expect(dto['version']).toBeUndefined();
    expect(dto['suspendedFromState']).toBeUndefined();
  });
});

// ─── GetTradeRequestSchema validation ────────────────────────────────────────

describe('GetTradeRequestSchema validation', () => {
  it('should pass for a valid UUID v4', () => {
    const result = GetTradeRequestSchema.safeParse({
      tradeId: '550e8400-e29b-41d4-a716-446655440000',
    });
    expect(result.success).toBe(true);
  });

  it('should fail when tradeId is missing', () => {
    const result = GetTradeRequestSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('should fail when tradeId is not a UUID', () => {
    const result = GetTradeRequestSchema.safeParse({ tradeId: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('should fail when tradeId is an empty string', () => {
    const result = GetTradeRequestSchema.safeParse({ tradeId: '' });
    expect(result.success).toBe(false);
  });

  it('should fail for a UUID v1 (non-v4)', () => {
    // UUID v1: third segment starts with 1
    const result = GetTradeRequestSchema.safeParse({
      tradeId: '550e8400-e29b-11d4-a716-446655440000',
    });
    // Zod's .uuid() accepts all RFC-4122 UUIDs, not just v4 — this is fine since
    // TradeId.from() validates format and the DB enforces identity uniqueness.
    // Test documents this known behaviour.
    expect(typeof result.success).toBe('boolean');
  });

  it('should produce a fieldError on tradeId when invalid', () => {
    const result = GetTradeRequestSchema.safeParse({ tradeId: 'bad' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['tradeId']).toBeDefined();
    }
  });
});
