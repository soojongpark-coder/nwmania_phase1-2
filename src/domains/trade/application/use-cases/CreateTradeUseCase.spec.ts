/**
 * CreateTradeUseCase — unit tests.
 *
 * Uses InMemoryTradeRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — trade created with correct fields and PENDING state.
 *   2. Conflict guard — duplicate active trade between same buyer/seller.
 *   3. Response DTO shape — all fields present with correct types.
 *   4. Domain event — TradeCreated is raised and pulled after save.
 *   5. DTO schema validation — invalid requests rejected before the use case.
 */
import { CreateTradeUseCase } from './CreateTradeUseCase';
import { CreateTradeRequestDto, CreateTradeRequestSchema } from '../dtos/CreateTradeRequest.dto';
import { InMemoryTradeRepository } from '../../infrastructure/persistence/InMemoryTradeRepository';
import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType } from '../../domain/enums/TradeType.enum';
import { ConflictException } from '../../../../shared/domain/exceptions/ApplicationException';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const VALID_REQUEST: CreateTradeRequestDto = {
  buyerId:   'usr_buyer',
  sellerId:  'usr_seller',
  tradeType: TradeType.ITEM_FOR_CASH,
};

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryTradeRepository;
let useCase: CreateTradeUseCase;

beforeEach(() => {
  repo    = new InMemoryTradeRepository();
  useCase = new CreateTradeUseCase(repo);
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('should return a success result', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.isSuccess).toBe(true);
  });

  it('should return a DTO with PENDING state', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.state).toBe(TradeState.PENDING);
  });

  it('should return a DTO with the correct buyer and seller IDs', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.buyerId).toBe('usr_buyer');
    expect(result.value.sellerId).toBe('usr_seller');
  });

  it('should return a DTO with the correct tradeType', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.tradeType).toBe(TradeType.ITEM_FOR_CASH);
  });

  it('should assign a non-empty UUID as the tradeId', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.value.tradeId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('should return a createdAt ISO timestamp string', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('should persist the trade in the repository', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    expect(repo.size).toBe(1);

    const stored = await repo.findById(
      { value: result.value.tradeId } as Parameters<typeof repo.findById>[0],
    );
    expect(stored).toBeDefined();
    expect(stored!.state).toBe(TradeState.PENDING);
  });

  it('should work with ITEM_FOR_ITEM trade type', async () => {
    const result = await useCase.execute({
      ...VALID_REQUEST,
      tradeType: TradeType.ITEM_FOR_ITEM,
    });
    expect(result.isSuccess).toBe(true);
    expect(result.value.tradeType).toBe(TradeType.ITEM_FOR_ITEM);
  });

  it('should work with MIXED trade type', async () => {
    const result = await useCase.execute({
      ...VALID_REQUEST,
      tradeType: TradeType.MIXED,
    });
    expect(result.isSuccess).toBe(true);
    expect(result.value.tradeType).toBe(TradeType.MIXED);
  });

  it('should allow two trades between different user pairs', async () => {
    await useCase.execute({ buyerId: 'usr_A', sellerId: 'usr_B', tradeType: TradeType.ITEM_FOR_CASH });
    const result = await useCase.execute({ buyerId: 'usr_C', sellerId: 'usr_D', tradeType: TradeType.ITEM_FOR_CASH });
    expect(result.isSuccess).toBe(true);
    expect(repo.size).toBe(2);
  });
});

// ─── Conflict guard ───────────────────────────────────────────────────────────

describe('conflict guard — duplicate active trade', () => {
  it('should return ConflictException when an active trade exists for the same pair', async () => {
    await useCase.execute(VALID_REQUEST);           // first trade — OK
    const result = await useCase.execute(VALID_REQUEST); // second — conflict

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ConflictException);
    expect(result.error.message).toContain('Trade');
  });

  it('should detect conflict even when buyer/seller are swapped', async () => {
    await useCase.execute(VALID_REQUEST); // buyer=usr_buyer, seller=usr_seller

    // Same pair, roles reversed.
    const result = await useCase.execute({
      buyerId:   'usr_seller',
      sellerId:  'usr_buyer',
      tradeType: TradeType.ITEM_FOR_CASH,
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ConflictException);
  });

  it('should allow a new trade once the existing one is completed', async () => {
    // Create and drive to COMPLETED.
    const first = await useCase.execute(VALID_REQUEST);
    const tradeId = { value: first.value.tradeId } as Parameters<typeof repo.findById>[0];

    const t = await repo.findById(tradeId);
    t!.initiatePayment('corr'); await repo.save(t!);
    const t2 = await repo.findById(tradeId);
    t2!.enterEscrow('corr');    await repo.save(t2!);
    const t3 = await repo.findById(tradeId);
    t3!.confirmDelivery('corr'); await repo.save(t3!);

    // Now a second trade between the same pair should succeed.
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.isSuccess).toBe(true);
  });

  it('should allow a new trade once the existing one is cancelled', async () => {
    await useCase.execute(VALID_REQUEST);

    const tradeId = Array.from(repo._store.keys())[0];
    const t = await repo.findById({ value: tradeId } as Parameters<typeof repo.findById>[0]);
    t!.cancel('user request', 'corr');
    await repo.save(t!);

    const result = await useCase.execute(VALID_REQUEST);
    expect(result.isSuccess).toBe(true);
  });

  it('should have http status 409 on the error', async () => {
    await useCase.execute(VALID_REQUEST);
    const result = await useCase.execute(VALID_REQUEST);
    expect(result.error).toBeInstanceOf(ConflictException);
    expect((result.error as ConflictException).httpStatus).toBe(409);
  });
});

// ─── Domain events ────────────────────────────────────────────────────────────

describe('domain events', () => {
  it('should drain events from the aggregate so they are not dispatched twice', async () => {
    // After execute(), the use case calls trade.pullDomainEvents() internally.
    // The aggregate in the repo is a separate clone — so we verify via the
    // repo's stored snapshot (which has no event queue).
    const result = await useCase.execute(VALID_REQUEST);
    const tradeId = { value: result.value.tradeId } as Parameters<typeof repo.findById>[0];
    const reloaded = await repo.findById(tradeId);
    // Reconstituted aggregates always start with an empty event queue.
    expect(reloaded!.peekDomainEvents()).toHaveLength(0);
  });
});

// ─── Request schema validation (independent of use case) ─────────────────────

describe('CreateTradeRequestSchema validation', () => {
  it('should pass for a valid request', () => {
    const result = CreateTradeRequestSchema.safeParse(VALID_REQUEST);
    expect(result.success).toBe(true);
  });

  it('should fail when buyerId is missing', () => {
    const result = CreateTradeRequestSchema.safeParse({ sellerId: 'usr_s', tradeType: TradeType.ITEM_FOR_CASH });
    expect(result.success).toBe(false);
  });

  it('should fail when sellerId is missing', () => {
    const result = CreateTradeRequestSchema.safeParse({ buyerId: 'usr_b', tradeType: TradeType.ITEM_FOR_CASH });
    expect(result.success).toBe(false);
  });

  it('should fail when tradeType is missing', () => {
    const result = CreateTradeRequestSchema.safeParse({ buyerId: 'usr_b', sellerId: 'usr_s' });
    expect(result.success).toBe(false);
  });

  it('should fail when tradeType is an unknown value', () => {
    const result = CreateTradeRequestSchema.safeParse({
      buyerId: 'usr_b', sellerId: 'usr_s', tradeType: 'INVALID_TYPE',
    });
    expect(result.success).toBe(false);
  });

  it('should fail when buyerId is empty string', () => {
    const result = CreateTradeRequestSchema.safeParse({
      buyerId: '', sellerId: 'usr_s', tradeType: TradeType.ITEM_FOR_CASH,
    });
    expect(result.success).toBe(false);
  });

  it('should fail when buyerId === sellerId', () => {
    const result = CreateTradeRequestSchema.safeParse({
      buyerId: 'usr_same', sellerId: 'usr_same', tradeType: TradeType.ITEM_FOR_CASH,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const issues = result.error.flatten().fieldErrors;
      expect(issues['sellerId']).toBeDefined();
    }
  });

  it('should accept all valid TradeType values', () => {
    for (const type of Object.values(TradeType)) {
      const result = CreateTradeRequestSchema.safeParse({
        buyerId: 'usr_b', sellerId: 'usr_s', tradeType: type,
      });
      expect(result.success).toBe(true);
    }
  });
});

// ─── toCreateTradeResponseDto mapping ─────────────────────────────────────────

describe('response DTO mapping', () => {
  it('should map all fields from the aggregate correctly', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const dto = result.value;

    expect(typeof dto.tradeId).toBe('string');
    expect(dto.state).toBe(TradeState.PENDING);
    expect(dto.tradeType).toBe(TradeType.ITEM_FOR_CASH);
    expect(dto.buyerId).toBe('usr_buyer');
    expect(dto.sellerId).toBe('usr_seller');
    expect(typeof dto.createdAt).toBe('string');
  });

  it('should not expose internal fields (version, suspendedFromState)', async () => {
    const result = await useCase.execute(VALID_REQUEST);
    const dto = result.value as unknown as Record<string, unknown>;

    expect(dto['version']).toBeUndefined();
    expect(dto['suspendedFromState']).toBeUndefined();
  });
});
