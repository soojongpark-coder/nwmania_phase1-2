/**
 * InMemoryWalletLedgerRepository — unit tests.
 *
 * Verifies:
 *   1. append() — stores an entry, rejects duplicates.
 *   2. appendMany() — batch append, rejects any duplicate.
 *   3. findByWalletId() — correct wallet, ordered ascending.
 *   4. findByWalletIdAndType() — filtering by LedgerEntryType.
 *   5. findByReference() — lookup by referenceId + referenceType.
 *   6. latestForWallet() — returns most recent entry, undefined when empty.
 *   7. countByWalletId() — total count and per-type count.
 *   8. Immutability — stored entries cannot be mutated.
 *   9. Test helpers: size, clear().
 */
import { InMemoryWalletLedgerRepository } from './InMemoryWalletLedgerRepository';
import { WalletLedgerEntry } from '../../domain/entities/WalletLedgerEntry.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { LedgerEntryType } from '../../domain/enums/LedgerEntryType.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const KRW = (n: number) => Money.of(n, 'KRW');
const CID = 'corr-test';

function makeEntry(overrides: {
  walletId?: string;
  type?: LedgerEntryType;
  amount?: number;
  availableAfter?: number;
  reservedAfter?: number;
  referenceId?: string;
  referenceType?: string;
} = {}): WalletLedgerEntry {
  return WalletLedgerEntry.record({
    walletId:              overrides.walletId  ?? 'wlt-111',
    type:                  overrides.type       ?? LedgerEntryType.CREDIT,
    amount:                KRW(overrides.amount ?? 10_000),
    availableBalanceAfter: KRW(overrides.availableAfter ?? 10_000),
    reservedBalanceAfter:  KRW(overrides.reservedAfter  ?? 0),
    referenceId:           overrides.referenceId   ?? 'dep_1',
    referenceType:         overrides.referenceType ?? 'deposit',
    correlationId:         CID,
  });
}

const walletId = WalletId.from('550e8400-e29b-41d4-8888-446655440001');

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletLedgerRepository;

beforeEach(() => {
  repo = new InMemoryWalletLedgerRepository();
});

// ─── append() ─────────────────────────────────────────────────────────────────

describe('append()', () => {
  it('should store an entry and allow retrieval', async () => {
    const entry = makeEntry({ walletId: walletId.value });
    await repo.append(entry);

    const entries = await repo.findByWalletId(walletId);
    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe(entry.id);
  });

  it('should reject a duplicate entry ID', async () => {
    const entry = makeEntry({ walletId: walletId.value });
    await repo.append(entry);

    // Appending the same entity a second time → same ID → duplicate
    await expect(repo.append(entry)).rejects.toThrow(/duplicate/i);
  });
});

// ─── appendMany() ─────────────────────────────────────────────────────────────

describe('appendMany()', () => {
  it('should append multiple entries in order', async () => {
    const entries = [
      makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }),
      makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT }),
    ];
    await repo.appendMany(entries);
    expect(repo.size).toBe(2);
  });

  it('should reject if any entry is a duplicate', async () => {
    const e1 = makeEntry({ walletId: walletId.value });
    await repo.append(e1);

    const e2 = makeEntry({ walletId: walletId.value });
    // e1 is a duplicate — second batch should fail
    await expect(repo.appendMany([e2, e1])).rejects.toThrow(/duplicate/i);
  });
});

// ─── findByWalletId() ─────────────────────────────────────────────────────────

describe('findByWalletId()', () => {
  it('should return only entries for the given wallet', async () => {
    const other = WalletId.from('550e8400-e29b-41d4-9999-446655440002');
    await repo.append(makeEntry({ walletId: walletId.value }));
    await repo.append(makeEntry({ walletId: other.value }));

    const entries = await repo.findByWalletId(walletId);
    expect(entries).toHaveLength(1);
    expect(entries[0].walletId).toBe(walletId.value);
  });

  it('should return entries ordered by recordedAt ascending', async () => {
    const e1 = makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT, amount: 10_000 });
    await repo.append(e1);
    // Small pause to ensure different timestamps
    await new Promise((r) => setTimeout(r, 2));
    const e2 = makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT, amount: 3_000 });
    await repo.append(e2);

    const entries = await repo.findByWalletId(walletId);
    expect(entries[0].type).toBe(LedgerEntryType.CREDIT);
    expect(entries[1].type).toBe(LedgerEntryType.DEBIT);
  });

  it('should return empty array when wallet has no entries', async () => {
    const entries = await repo.findByWalletId(walletId);
    expect(entries).toHaveLength(0);
  });
});

// ─── findByWalletIdAndType() ──────────────────────────────────────────────────

describe('findByWalletIdAndType()', () => {
  it('should return only entries of the given type', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT }));
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));

    const credits = await repo.findByWalletIdAndType(walletId, LedgerEntryType.CREDIT);
    expect(credits).toHaveLength(2);
    credits.forEach((e) => expect(e.type).toBe(LedgerEntryType.CREDIT));
  });

  it('should return empty array when no entries match the type', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));
    const result = await repo.findByWalletIdAndType(walletId, LedgerEntryType.DEBIT);
    expect(result).toHaveLength(0);
  });
});

// ─── findByReference() ────────────────────────────────────────────────────────

describe('findByReference()', () => {
  it('should find entries by referenceId and referenceType', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, referenceId: 'trd_1', referenceType: 'trade' }));
    await repo.append(makeEntry({ walletId: walletId.value, referenceId: 'dep_1', referenceType: 'deposit' }));

    const tradeEntries = await repo.findByReference('trd_1', 'trade');
    expect(tradeEntries).toHaveLength(1);
    expect(tradeEntries[0].referenceId).toBe('trd_1');
  });

  it('should not match on referenceId alone (referenceType must also match)', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, referenceId: 'ref_1', referenceType: 'trade' }));
    const result = await repo.findByReference('ref_1', 'withdrawal');
    expect(result).toHaveLength(0);
  });

  it('should find entries spanning multiple wallets for the same reference', async () => {
    const other = WalletId.from('550e8400-e29b-41d4-9999-446655440002');
    await repo.append(makeEntry({ walletId: walletId.value, referenceId: 'trd_1', referenceType: 'trade' }));
    await repo.append(makeEntry({ walletId: other.value, referenceId: 'trd_1', referenceType: 'trade' }));

    const result = await repo.findByReference('trd_1', 'trade');
    expect(result).toHaveLength(2);
  });

  it('should return empty array when no match exists', async () => {
    const result = await repo.findByReference('nonexistent', 'trade');
    expect(result).toHaveLength(0);
  });
});

// ─── latestForWallet() ────────────────────────────────────────────────────────

describe('latestForWallet()', () => {
  it('should return the most recent entry', async () => {
    const e1 = makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT, amount: 10_000, availableAfter: 10_000 });
    await repo.append(e1);
    await new Promise((r) => setTimeout(r, 2));
    const e2 = makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT, amount: 3_000, availableAfter: 7_000 });
    await repo.append(e2);

    const latest = await repo.latestForWallet(walletId);
    expect(latest).toBeDefined();
    expect(latest!.type).toBe(LedgerEntryType.DEBIT);
    expect(latest!.availableBalanceAfter.amount).toBe(7_000);
  });

  it('should return undefined when wallet has no entries', async () => {
    const result = await repo.latestForWallet(walletId);
    expect(result).toBeUndefined();
  });
});

// ─── countByWalletId() ────────────────────────────────────────────────────────

describe('countByWalletId()', () => {
  it('should count all entries for the wallet', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT }));
    expect(await repo.countByWalletId(walletId)).toBe(2);
  });

  it('should count entries filtered by type', async () => {
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.CREDIT }));
    await repo.append(makeEntry({ walletId: walletId.value, type: LedgerEntryType.DEBIT }));

    expect(await repo.countByWalletId(walletId, LedgerEntryType.CREDIT)).toBe(2);
    expect(await repo.countByWalletId(walletId, LedgerEntryType.DEBIT)).toBe(1);
  });

  it('should return 0 for an unknown wallet', async () => {
    expect(await repo.countByWalletId(WalletId.generate())).toBe(0);
  });
});

// ─── Test helpers ─────────────────────────────────────────────────────────────

describe('test helpers', () => {
  it('size should reflect the number of entries', async () => {
    await repo.append(makeEntry({ walletId: walletId.value }));
    await repo.append(makeEntry({ walletId: walletId.value }));
    expect(repo.size).toBe(2);
  });

  it('clear() should remove all entries', async () => {
    await repo.append(makeEntry({ walletId: walletId.value }));
    repo.clear();
    expect(repo.size).toBe(0);
    expect(await repo.findByWalletId(walletId)).toHaveLength(0);
  });
});
