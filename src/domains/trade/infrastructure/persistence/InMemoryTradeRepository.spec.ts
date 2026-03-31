/**
 * InMemoryTradeRepository — unit tests.
 *
 * Verifies:
 *   1. save() / findById() round-trip.
 *   2. Optimistic concurrency enforcement.
 *   3. All query methods (findByBuyerId, findBySellerId, findActiveByUserId,
 *      findByState, existsById).
 *   4. Deep-clone isolation (mutating a loaded entity does not affect the store).
 *   5. Test helpers: seed(), clear(), size.
 *
 * Zero external dependencies — no DB, no HTTP, no event bus.
 */
import { InMemoryTradeRepository } from './InMemoryTradeRepository';
import { Trade } from '../../domain/entities/Trade.entity';
import { TradeId } from '../../domain/value-objects/TradeId.vo';
import { TradeState } from '../../domain/enums/TradeState.enum';
import { TradeType } from '../../domain/enums/TradeType.enum';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const CID = 'test-correlation';

function makeTrade(buyerId = 'usr_buyer', sellerId = 'usr_seller'): Trade {
  return Trade.create({
    buyerId,
    sellerId,
    type: TradeType.ITEM_FOR_CASH,
    correlationId: CID,
  });
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryTradeRepository;

beforeEach(() => {
  repo = new InMemoryTradeRepository();
});

// ─── save() + findById() ──────────────────────────────────────────────────────

describe('save() and findById()', () => {
  it('should persist a new trade and retrieve it by ID', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    expect(loaded).toBeDefined();
    expect(loaded!.id.value).toBe(trade.id.value);
    expect(loaded!.state).toBe(TradeState.PENDING);
    expect(loaded!.buyerId).toBe('usr_buyer');
    expect(loaded!.sellerId).toBe('usr_seller');
  });

  it('should return undefined for an unknown ID', async () => {
    const result = await repo.findById(TradeId.generate());
    expect(result).toBeUndefined();
  });

  it('should increment the version from 0 to 1 on first save', async () => {
    const trade = makeTrade();
    expect(trade.version).toBe(0);

    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    expect(loaded!.version).toBe(1);
  });

  it('should increment version on each subsequent save', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    // Load it back (version === 1), mutate, save again.
    const v1 = await repo.findById(trade.id);
    v1!.initiatePayment(CID);
    await repo.save(v1!);

    const v2 = await repo.findById(trade.id);
    expect(v2!.version).toBe(2);
    expect(v2!.state).toBe(TradeState.IN_PAYMENT);
  });

  it('should persist state transitions correctly', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    loaded!.initiatePayment(CID);
    await repo.save(loaded!);

    const updated = await repo.findById(trade.id);
    expect(updated!.state).toBe(TradeState.IN_PAYMENT);
  });
});

// ─── Optimistic concurrency ───────────────────────────────────────────────────

describe('Optimistic concurrency', () => {
  it('should throw ConcurrencyConflictException when versions conflict', async () => {
    const trade = makeTrade();
    await repo.save(trade); // stored version = 1, entity still at version 0

    // The entity still has version 0. Stored version is now 1.
    // Saving the same (unmodified) entity means version 0 ≠ stored 1 → conflict.
    // This simulates: request A and B both load trade (v0); A saves first
    // (stored → v1); B tries to save (v0 ≠ v1).
    await expect(repo.save(trade)).rejects.toThrow(ConcurrencyConflictException);
  });

  it('should allow sequential saves when loading between operations', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const v1 = await repo.findById(trade.id); // version = 1
    v1!.initiatePayment(CID);
    await repo.save(v1!); // v1.version (1) === stored (1) → OK, stored becomes 2

    const v2 = await repo.findById(trade.id); // version = 2
    v2!.enterEscrow(CID);
    await expect(repo.save(v2!)).resolves.not.toThrow();
  });
});

// ─── findByBuyerId() ──────────────────────────────────────────────────────────

describe('findByBuyerId()', () => {
  it('should return trades where the user is the buyer', async () => {
    const t1 = makeTrade('usr_A', 'usr_X');
    const t2 = makeTrade('usr_A', 'usr_Y');
    const t3 = makeTrade('usr_B', 'usr_A'); // usr_A is seller here
    await repo.save(t1);
    await repo.save(t2);
    await repo.save(t3);

    const result = await repo.findByBuyerId('usr_A');
    expect(result).toHaveLength(2);
    result.forEach((t) => expect(t.buyerId).toBe('usr_A'));
  });

  it('should return empty array when no trades found', async () => {
    const result = await repo.findByBuyerId('usr_nobody');
    expect(result).toEqual([]);
  });
});

// ─── findBySellerId() ─────────────────────────────────────────────────────────

describe('findBySellerId()', () => {
  it('should return trades where the user is the seller', async () => {
    const t1 = makeTrade('usr_A', 'usr_S');
    const t2 = makeTrade('usr_B', 'usr_S');
    await repo.save(t1);
    await repo.save(t2);

    const result = await repo.findBySellerId('usr_S');
    expect(result).toHaveLength(2);
    result.forEach((t) => expect(t.sellerId).toBe('usr_S'));
  });
});

// ─── findActiveByUserId() ─────────────────────────────────────────────────────

describe('findActiveByUserId()', () => {
  it('should return non-terminal trades for a user as buyer or seller', async () => {
    const asBuyer  = makeTrade('usr_A', 'usr_X');
    const asSeller = makeTrade('usr_Y', 'usr_A');
    await repo.save(asBuyer);
    await repo.save(asSeller);

    const result = await repo.findActiveByUserId('usr_A');
    expect(result).toHaveLength(2);
  });

  it('should exclude COMPLETED trades', async () => {
    const trade = makeTrade('usr_A', 'usr_B');
    await repo.save(trade);

    // Drive to COMPLETED through the full path.
    const v1 = await repo.findById(trade.id);
    v1!.initiatePayment(CID); await repo.save(v1!);
    const v2 = await repo.findById(trade.id);
    v2!.enterEscrow(CID);     await repo.save(v2!);
    const v3 = await repo.findById(trade.id);
    v3!.confirmDelivery(CID); await repo.save(v3!);

    const active = await repo.findActiveByUserId('usr_A');
    expect(active).toHaveLength(0);
  });

  it('should exclude CANCELLED trades', async () => {
    const trade = makeTrade('usr_A', 'usr_B');
    await repo.save(trade);

    const v1 = await repo.findById(trade.id);
    v1!.cancel('user request', CID);
    await repo.save(v1!);

    const active = await repo.findActiveByUserId('usr_A');
    expect(active).toHaveLength(0);
  });

  it('should include SUSPENDED and DISPUTED trades', async () => {
    const t1 = makeTrade('usr_A', 'usr_B');
    const t2 = makeTrade('usr_A', 'usr_C');
    await repo.save(t1);
    await repo.save(t2);

    // Suspend t1.
    const v1 = await repo.findById(t1.id);
    v1!.suspend('flag_001', CID);
    await repo.save(v1!);

    // Drive t2 to DISPUTED.
    const v2a = await repo.findById(t2.id);
    v2a!.initiatePayment(CID); await repo.save(v2a!);
    const v2b = await repo.findById(t2.id);
    v2b!.enterEscrow(CID);     await repo.save(v2b!);
    const v2c = await repo.findById(t2.id);
    v2c!.raiseDispute('usr_A', 'missing item', CID); await repo.save(v2c!);

    const active = await repo.findActiveByUserId('usr_A');
    expect(active).toHaveLength(2);
  });
});

// ─── findByState() ────────────────────────────────────────────────────────────

describe('findByState()', () => {
  it('should return only trades in the given state', async () => {
    const t1 = makeTrade('usr_A', 'usr_B');
    const t2 = makeTrade('usr_C', 'usr_D');
    await repo.save(t1);
    await repo.save(t2);

    // Move t1 to IN_PAYMENT.
    const v1 = await repo.findById(t1.id);
    v1!.initiatePayment(CID);
    await repo.save(v1!);

    const inPayment = await repo.findByState(TradeState.IN_PAYMENT);
    expect(inPayment).toHaveLength(1);
    expect(inPayment[0].id.value).toBe(t1.id.value);

    const pending = await repo.findByState(TradeState.PENDING);
    expect(pending).toHaveLength(1);
    expect(pending[0].id.value).toBe(t2.id.value);
  });

  it('should respect the limit parameter', async () => {
    for (let i = 0; i < 5; i++) {
      await repo.save(makeTrade(`usr_buyer_${i}`, `usr_seller_${i}`));
    }
    const result = await repo.findByState(TradeState.PENDING, 3);
    expect(result).toHaveLength(3);
  });

  it('should return empty array when no trades match', async () => {
    await repo.save(makeTrade());
    const result = await repo.findByState(TradeState.COMPLETED);
    expect(result).toEqual([]);
  });
});

// ─── existsById() ─────────────────────────────────────────────────────────────

describe('existsById()', () => {
  it('should return true for a saved trade', async () => {
    const trade = makeTrade();
    await repo.save(trade);
    expect(await repo.existsById(trade.id)).toBe(true);
  });

  it('should return false for an unknown ID', async () => {
    expect(await repo.existsById(TradeId.generate())).toBe(false);
  });
});

// ─── Deep-clone isolation ─────────────────────────────────────────────────────

describe('Deep-clone isolation', () => {
  it('should not reflect mutations to a loaded entity in the store', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const loaded = await repo.findById(trade.id);
    // Mutate the loaded entity without saving.
    loaded!.initiatePayment(CID);

    // The store must still have the original PENDING state.
    const reloaded = await repo.findById(trade.id);
    expect(reloaded!.state).toBe(TradeState.PENDING);
  });

  it('should not let two loads share the same Date reference', async () => {
    const trade = makeTrade();
    await repo.save(trade);

    const a = await repo.findById(trade.id);
    const b = await repo.findById(trade.id);
    expect(a!.createdAt).not.toBe(b!.createdAt); // different object references
    expect(a!.createdAt.getTime()).toBe(b!.createdAt.getTime()); // same value
  });
});

// ─── seed() / clear() / size ──────────────────────────────────────────────────

describe('Test helpers', () => {
  it('seed() should insert a trade bypassing save() version logic', async () => {
    const trade = Trade.reconstitute({
      id: TradeId.generate().value,
      buyerId: 'usr_buyer',
      sellerId: 'usr_seller',
      type: TradeType.ITEM_FOR_CASH,
      state: TradeState.IN_ESCROW,
      version: 5,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    repo.seed(trade);
    const loaded = await repo.findById(trade.id);
    expect(loaded!.state).toBe(TradeState.IN_ESCROW);
    expect(loaded!.version).toBe(5);
  });

  it('seed() should set version to at least 1 for version-0 entities', async () => {
    const trade = makeTrade(); // version === 0
    repo.seed(trade);
    const loaded = await repo.findById(trade.id);
    expect(loaded!.version).toBeGreaterThanOrEqual(1);
  });

  it('size should reflect the number of stored trades', async () => {
    expect(repo.size).toBe(0);
    await repo.save(makeTrade('usr_A', 'usr_B'));
    expect(repo.size).toBe(1);
    await repo.save(makeTrade('usr_C', 'usr_D'));
    expect(repo.size).toBe(2);
  });

  it('clear() should empty the store', async () => {
    await repo.save(makeTrade());
    repo.clear();
    expect(repo.size).toBe(0);
  });
});
