/**
 * InMemoryWalletRepository — unit tests.
 *
 * Verifies:
 *   1. save() + findById() round-trip — new wallet.
 *   2. save() + findById() round-trip — after balance mutations.
 *   3. findByUserId() — happy path and miss.
 *   4. getBalance() — returns correct available/reserved.
 *   5. getStatus()  — reflects status changes.
 *   6. existsById() / existsByUserId().
 *   7. Optimistic concurrency — ConcurrencyConflictException on version mismatch.
 *   8. Sequential saves succeed when loading between operations.
 *   9. Ledger entries persisted atomically with save().
 *  10. Deep-clone isolation — mutating a loaded aggregate doesn't affect the store.
 *  11. Test helpers: seed(), size, ledgerSize, clear().
 */
import { InMemoryWalletRepository } from './InMemoryWalletRepository';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { WalletStatus } from '../../domain/enums/WalletStatus.enum';
import { ConcurrencyConflictException } from '../../../../shared/domain/exceptions/DomainException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID = 'corr-test';
const KRW = (n: number) => Money.of(n, 'KRW');

function openWallet(userId = 'usr_1', currency = 'KRW'): WalletAccount {
  const w = WalletAccount.open({ userId, currency, correlationId: CID });
  w.pullDomainEvents();
  return w;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletRepository;

beforeEach(() => {
  repo = new InMemoryWalletRepository();
});

// ─── save() + findById() ──────────────────────────────────────────────────────

describe('save() and findById()', () => {
  it('should persist a new wallet and retrieve it by ID', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    expect(loaded).toBeDefined();
    expect(loaded!.id.value).toBe(wallet.id.value);
    expect(loaded!.userId).toBe('usr_1');
    expect(loaded!.currency).toBe('KRW');
    expect(loaded!.status).toBe(WalletStatus.ACTIVE);
    expect(loaded!.balance.available.isZero).toBe(true);
  });

  it('should return undefined for an unknown ID', async () => {
    const result = await repo.findById(WalletId.generate());
    expect(result).toBeUndefined();
  });

  it('should persist balance changes after credit', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const updated = await repo.findById(wallet.id);
    expect(updated!.balance.available.amount).toBe(50_000);
  });

  it('should persist reservation state changes', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    await repo.save(w2!);

    const w3 = await repo.findById(wallet.id);
    expect(w3!.balance.reserved.amount).toBe(10_000);
    expect(w3!.activeReservations).toHaveLength(1);
  });
});

// ─── findByUserId() ───────────────────────────────────────────────────────────

describe('findByUserId()', () => {
  it('should find a wallet by userId and currency', async () => {
    const wallet = openWallet('usr_abc', 'KRW');
    await repo.save(wallet);

    const found = await repo.findByUserId('usr_abc', 'KRW');
    expect(found).toBeDefined();
    expect(found!.userId).toBe('usr_abc');
  });

  it('should return undefined when no wallet exists for the user', async () => {
    const result = await repo.findByUserId('usr_unknown', 'KRW');
    expect(result).toBeUndefined();
  });

  it('should return undefined when currency does not match', async () => {
    await repo.save(openWallet('usr_1', 'KRW'));
    const result = await repo.findByUserId('usr_1', 'USD');
    expect(result).toBeUndefined();
  });

  it('should find the correct wallet when multiple users exist', async () => {
    await repo.save(openWallet('usr_A', 'KRW'));
    await repo.save(openWallet('usr_B', 'KRW'));

    const found = await repo.findByUserId('usr_B', 'KRW');
    expect(found!.userId).toBe('usr_B');
  });

  it('should be case-insensitive on currency lookup', async () => {
    await repo.save(openWallet('usr_1', 'KRW'));
    const found = await repo.findByUserId('usr_1', 'krw');
    expect(found).toBeDefined();
  });
});

// ─── getBalance() ─────────────────────────────────────────────────────────────

describe('getBalance()', () => {
  it('should return zero balance for a newly saved wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const balance = await repo.getBalance(wallet.id);
    expect(balance).toBeDefined();
    expect(balance!.available.isZero).toBe(true);
    expect(balance!.reserved.isZero).toBe(true);
  });

  it('should reflect balance after credit and reserve', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.reserve('res_1', KRW(10_000), { referenceId: 'trd', referenceType: 'trade' }, undefined, CID);
    await repo.save(w2!);

    const balance = await repo.getBalance(wallet.id);
    expect(balance!.available.amount).toBe(40_000);
    expect(balance!.reserved.amount).toBe(10_000);
  });

  it('should return undefined for unknown wallet', async () => {
    const result = await repo.getBalance(WalletId.generate());
    expect(result).toBeUndefined();
  });
});

// ─── getStatus() ──────────────────────────────────────────────────────────────

describe('getStatus()', () => {
  it('should return ACTIVE for a new wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    expect(await repo.getStatus(wallet.id)).toBe(WalletStatus.ACTIVE);
  });

  it('should reflect FROZEN after freeze', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.freeze('risk', CID);
    await repo.save(loaded!);

    expect(await repo.getStatus(wallet.id)).toBe(WalletStatus.FROZEN);
  });

  it('should return undefined for unknown wallet', async () => {
    expect(await repo.getStatus(WalletId.generate())).toBeUndefined();
  });
});

// ─── existsById() / existsByUserId() ─────────────────────────────────────────

describe('existsById() and existsByUserId()', () => {
  it('existsById — returns true after save', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    expect(await repo.existsById(wallet.id)).toBe(true);
  });

  it('existsById — returns false for unknown ID', async () => {
    expect(await repo.existsById(WalletId.generate())).toBe(false);
  });

  it('existsByUserId — returns true after save', async () => {
    await repo.save(openWallet('usr_1', 'KRW'));
    expect(await repo.existsByUserId('usr_1', 'KRW')).toBe(true);
  });

  it('existsByUserId — returns false for unknown user', async () => {
    expect(await repo.existsByUserId('usr_unknown', 'KRW')).toBe(false);
  });
});

// ─── Optimistic concurrency ───────────────────────────────────────────────────

describe('optimistic concurrency', () => {
  it('should throw ConcurrencyConflictException when versions conflict', async () => {
    const wallet = openWallet();
    await repo.save(wallet); // stored version = 1, entity still at version 0

    // Entity still has version 0; stored is now 1 — conflict.
    await expect(repo.save(wallet)).rejects.toThrow(ConcurrencyConflictException);
  });

  it('should allow sequential saves when loading between operations', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const v1 = await repo.findById(wallet.id);
    v1!.credit(KRW(10_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(v1!); // version 1 → 2

    const v2 = await repo.findById(wallet.id);
    v2!.credit(KRW(5_000), { referenceId: 'dep2', referenceType: 'deposit' }, CID);
    await repo.save(v2!); // version 2 → 3

    const final = await repo.findById(wallet.id);
    expect(final!.balance.available.amount).toBe(15_000);
  });
});

// ─── Ledger entry atomicity ───────────────────────────────────────────────────

describe('ledger entry atomicity', () => {
  it('should persist ledger entries produced during save()', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(10_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    expect(repo.ledgerSize).toBe(1);
  });

  it('should accumulate ledger entries across multiple saves', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.debit(KRW(5_000), { referenceId: 'wd', referenceType: 'withdrawal' }, CID);
    await repo.save(w2!);

    expect(repo.ledgerSize).toBe(2);
  });

  it('should not persist ledger entries if concurrency check fails', async () => {
    const wallet = openWallet();
    await repo.save(wallet); // stored v=1

    // Stale entity — credit would produce a ledger entry
    wallet.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);

    await expect(repo.save(wallet)).rejects.toThrow(ConcurrencyConflictException);
    // No ledger entry should have been stored
    expect(repo.ledgerSize).toBe(0);
  });
});

// ─── Deep-clone isolation ─────────────────────────────────────────────────────

describe('deep-clone isolation', () => {
  it('mutating a loaded aggregate should not affect the stored snapshot', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    // Mutate without saving
    loaded!.credit(KRW(99_999), { referenceId: 'x', referenceType: 'x' }, CID);

    const reloaded = await repo.findById(wallet.id);
    expect(reloaded!.balance.available.isZero).toBe(true);
  });
});

// ─── Test helpers ─────────────────────────────────────────────────────────────

describe('test helpers', () => {
  it('seed() should store a wallet at version 1 without event/ledger side-effects', async () => {
    const wallet = openWallet();
    repo.seed(wallet);

    expect(repo.size).toBe(1);
    expect(repo.ledgerSize).toBe(0); // seed does not process ledger entries
    const loaded = await repo.findById(wallet.id);
    expect(loaded).toBeDefined();
  });

  it('size should count the number of wallets', async () => {
    await repo.save(openWallet('usr_A'));
    await repo.save(openWallet('usr_B'));
    expect(repo.size).toBe(2);
  });

  it('clear() should remove all wallets and ledger entries', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(1_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    repo.clear();
    expect(repo.size).toBe(0);
    expect(repo.ledgerSize).toBe(0);
  });
});
