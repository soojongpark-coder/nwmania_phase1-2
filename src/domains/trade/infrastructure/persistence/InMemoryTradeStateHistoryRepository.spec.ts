/**
 * InMemoryTradeStateHistoryRepository — unit tests.
 *
 * Verifies:
 *   1. append() stores entries and rejects duplicates.
 *   2. findByTradeId() returns entries ordered by transitionedAt asc.
 *   3. latestForTrade() returns the most recent entry.
 *   4. countTransitionsToState() counts correctly.
 *   5. Immutability — stored entries cannot be mutated.
 *   6. clear() / size helpers.
 */
import { InMemoryTradeStateHistoryRepository } from './InMemoryTradeStateHistoryRepository';
import { TradeId } from '../../domain/value-objects/TradeId.vo';
import { TradeStateHistoryEntry } from '../../domain/repository/TradeStateHistoryEntry';
import { TradeState } from '../../domain/enums/TradeState.enum';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const TRADE_ID_A = TradeId.generate();
const TRADE_ID_B = TradeId.generate();
const CID = 'test-corr';

let seq = 0;
function makeEntry(
  tradeId: TradeId,
  toState: TradeState,
  fromState: TradeState | null = null,
  offsetMs = 0,
): TradeStateHistoryEntry {
  seq++;
  return {
    id:             `entry-${seq}`,
    tradeId:        tradeId.value,
    fromState,
    toState,
    transitionedAt: new Date(Date.now() + offsetMs),
    correlationId:  CID,
    triggeredBy:    'usr_actor',
  };
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryTradeStateHistoryRepository;

beforeEach(() => {
  repo = new InMemoryTradeStateHistoryRepository();
  seq = 0;
});

// ─── append() ─────────────────────────────────────────────────────────────────

describe('append()', () => {
  it('should store an entry and make it findable', async () => {
    const entry = makeEntry(TRADE_ID_A, TradeState.PENDING);
    await repo.append(entry);

    const history = await repo.findByTradeId(TRADE_ID_A);
    expect(history).toHaveLength(1);
    expect(history[0].toState).toBe(TradeState.PENDING);
  });

  it('should reject a duplicate id', async () => {
    const entry = makeEntry(TRADE_ID_A, TradeState.PENDING);
    await repo.append(entry);
    await expect(repo.append(entry)).rejects.toThrow(/duplicate entry id/i);
  });

  it('should allow entries with different ids for the same trade', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING,     null,               0));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT, TradeState.PENDING, 100));
    expect(repo.size).toBe(2);
  });
});

// ─── findByTradeId() ──────────────────────────────────────────────────────────

describe('findByTradeId()', () => {
  it('should return only entries for the given trade', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING));
    await repo.append(makeEntry(TRADE_ID_B, TradeState.PENDING));

    const result = await repo.findByTradeId(TRADE_ID_A);
    expect(result).toHaveLength(1);
    expect(result[0].tradeId).toBe(TRADE_ID_A.value);
  });

  it('should return entries ordered by transitionedAt ascending', async () => {
    // Insert out of time order.
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT,  TradeState.PENDING,     200));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING,     null,                     0));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_ESCROW,  TradeState.IN_PAYMENT,  400));

    const history = await repo.findByTradeId(TRADE_ID_A);
    expect(history.map((e) => e.toState)).toEqual([
      TradeState.PENDING,
      TradeState.IN_PAYMENT,
      TradeState.IN_ESCROW,
    ]);
  });

  it('should return empty array for a trade with no history', async () => {
    const result = await repo.findByTradeId(TradeId.generate());
    expect(result).toEqual([]);
  });
});

// ─── latestForTrade() ─────────────────────────────────────────────────────────

describe('latestForTrade()', () => {
  it('should return the most recent entry', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING,     null,                     0));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT,  TradeState.PENDING,     100));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_ESCROW,  TradeState.IN_PAYMENT,  200));

    const latest = await repo.latestForTrade(TRADE_ID_A);
    expect(latest?.toState).toBe(TradeState.IN_ESCROW);
  });

  it('should return undefined when no history exists', async () => {
    const result = await repo.latestForTrade(TradeId.generate());
    expect(result).toBeUndefined();
  });
});

// ─── countTransitionsToState() ───────────────────────────────────────────────

describe('countTransitionsToState()', () => {
  it('should count how many times a trade entered a given state', async () => {
    // Simulates two payment attempts (PAYMENT_FAILED then retry).
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT,     TradeState.PENDING,        100));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PAYMENT_FAILED, TradeState.IN_PAYMENT,     200));
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT,     TradeState.PAYMENT_FAILED, 300));

    const attempts = await repo.countTransitionsToState(
      TRADE_ID_A,
      TradeState.IN_PAYMENT,
    );
    expect(attempts).toBe(2);
  });

  it('should return 0 when the state has never been entered', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING));
    const count = await repo.countTransitionsToState(
      TRADE_ID_A,
      TradeState.COMPLETED,
    );
    expect(count).toBe(0);
  });

  it('should scope the count to the given trade only', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.IN_PAYMENT));
    await repo.append(makeEntry(TRADE_ID_B, TradeState.IN_PAYMENT));
    await repo.append(makeEntry(TRADE_ID_B, TradeState.IN_PAYMENT));

    const countA = await repo.countTransitionsToState(TRADE_ID_A, TradeState.IN_PAYMENT);
    const countB = await repo.countTransitionsToState(TRADE_ID_B, TradeState.IN_PAYMENT);
    expect(countA).toBe(1);
    expect(countB).toBe(2);
  });
});

// ─── Immutability ─────────────────────────────────────────────────────────────

describe('Immutability', () => {
  it('stored entries should be frozen (Object.isFrozen)', async () => {
    const entry = makeEntry(TRADE_ID_A, TradeState.PENDING);
    await repo.append(entry);

    const [stored] = await repo.findByTradeId(TRADE_ID_A);
    // In strict mode, mutating a frozen object throws.
    expect(() => {
      (stored as { toState: string }).toState = 'MUTATED';
    }).toThrow();
  });
});

// ─── Test helpers ─────────────────────────────────────────────────────────────

describe('Test helpers', () => {
  it('size should reflect total entries across all trades', async () => {
    expect(repo.size).toBe(0);
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING));
    await repo.append(makeEntry(TRADE_ID_B, TradeState.PENDING));
    expect(repo.size).toBe(2);
  });

  it('clear() should remove all entries', async () => {
    await repo.append(makeEntry(TRADE_ID_A, TradeState.PENDING));
    repo.clear();
    expect(repo.size).toBe(0);
    const history = await repo.findByTradeId(TRADE_ID_A);
    expect(history).toEqual([]);
  });
});
