/**
 * GetWalletBalanceUseCase — unit tests.
 *
 * Uses InMemoryWalletRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Happy path — existing wallet returned with correct shape and types.
 *   2. Balance accuracy — DTO reflects the current balance after mutations.
 *   3. Status accuracy — DTO reflects the current wallet status.
 *   4. Not found — NotFoundException returned when the ID does not exist.
 *   5. Response DTO shape — all expected fields present, internal fields absent.
 *   6. Request schema validation — malformed UUIDs rejected before the use case.
 */
import { GetWalletBalanceUseCase } from './GetWalletBalanceUseCase';
import { GetWalletBalanceRequestSchema } from '../dtos/GetWalletBalanceRequest.dto';
import { InMemoryWalletRepository } from '../../infrastructure/persistence/InMemoryWalletRepository';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { Money } from '../../domain/value-objects/Money.vo';
import { WalletStatus } from '../../domain/enums/WalletStatus.enum';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID = 'corr-test';
const KRW = (n: number) => Money.of(n, 'KRW');

function openWallet(userId = 'usr_1', currency = 'KRW'): WalletAccount {
  const w = WalletAccount.open({ userId, currency, correlationId: CID });
  w.pullDomainEvents(); // consume events so they don't linger
  return w;
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletRepository;
let useCase: GetWalletBalanceUseCase;

beforeEach(() => {
  repo    = new InMemoryWalletRepository();
  useCase = new GetWalletBalanceUseCase(repo);
});

// ─── Happy path ───────────────────────────────────────────────────────────────

describe('happy path', () => {
  it('should return a success result for an existing wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('should return the correct walletId', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.walletId).toBe(wallet.id.value);
  });

  it('should return the correct userId and currency', async () => {
    const wallet = openWallet('usr_abc', 'KRW');
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.userId).toBe('usr_abc');
    expect(result.value.currency).toBe('KRW');
  });

  it('should return createdAt and updatedAt as ISO strings', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.createdAt)).not.toThrow();
    expect(() => new Date(result.value.updatedAt)).not.toThrow();
  });
});

// ─── Balance accuracy ─────────────────────────────────────────────────────────

describe('balance accuracy', () => {
  it('should return zero balances for a freshly opened wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.availableBalance).toBe(0);
    expect(result.value.reservedBalance).toBe(0);
    expect(result.value.totalBalance).toBe(0);
  });

  it('should reflect available balance after a credit', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.availableBalance).toBe(50_000);
    expect(result.value.reservedBalance).toBe(0);
    expect(result.value.totalBalance).toBe(50_000);
  });

  it('should reflect reserved balance after a reservation', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.reserve('res_1', KRW(10_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    await repo.save(w2!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.availableBalance).toBe(40_000);
    expect(result.value.reservedBalance).toBe(10_000);
    expect(result.value.totalBalance).toBe(50_000);
  });

  it('totalBalance should equal availableBalance + reservedBalance', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(100_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.reserve('res_1', KRW(30_000), { referenceId: 'trd_1', referenceType: 'trade' }, undefined, CID);
    await repo.save(w2!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    const dto = result.value;
    expect(dto.totalBalance).toBe(dto.availableBalance + dto.reservedBalance);
  });

  it('should reflect reduced balance after a debit', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.debit(KRW(20_000), { referenceId: 'wd_1', referenceType: 'withdrawal' }, CID);
    await repo.save(w2!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.availableBalance).toBe(30_000);
    expect(result.value.totalBalance).toBe(30_000);
  });

  it('should return balance as integers (not floating-point)', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(12_345), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(Number.isInteger(result.value.availableBalance)).toBe(true);
    expect(Number.isInteger(result.value.reservedBalance)).toBe(true);
    expect(Number.isInteger(result.value.totalBalance)).toBe(true);
  });
});

// ─── Status accuracy ──────────────────────────────────────────────────────────

describe('status accuracy', () => {
  it('should return ACTIVE status for a new wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.status).toBe(WalletStatus.ACTIVE);
  });

  it('should return FROZEN status after freeze', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.freeze('risk', CID);
    await repo.save(loaded!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.status).toBe(WalletStatus.FROZEN);
  });

  it('should return ACTIVE status after unfreeze', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.freeze('risk', CID);
    await repo.save(w1!);

    const w2 = await repo.findById(wallet.id);
    w2!.unfreeze(CID);
    await repo.save(w2!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.status).toBe(WalletStatus.ACTIVE);
  });

  it('should return CLOSED status after close', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.close(CID); // zero balance, no reservations
    await repo.save(loaded!);

    const result = await useCase.execute({ walletId: wallet.id.value });
    expect(result.value.status).toBe(WalletStatus.CLOSED);
  });
});

// ─── Not found ────────────────────────────────────────────────────────────────

describe('not found', () => {
  it('should return a failure result when the wallet does not exist', async () => {
    const result = await useCase.execute({
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.isFailure).toBe(true);
  });

  it('should return a NotFoundException', async () => {
    const result = await useCase.execute({
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('should include the walletId in the error message', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const result = await useCase.execute({ walletId: id });
    expect(result.error.message).toContain(id);
  });

  it('should return httpStatus 404', async () => {
    const result = await useCase.execute({
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('should not find a different wallet when multiple exist', async () => {
    await repo.save(openWallet('usr_A'));
    await repo.save(openWallet('usr_B'));

    const result = await useCase.execute({
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('should isolate wallets — looking up wallet A does not return wallet B data', async () => {
    const walletA = openWallet('usr_A');
    const walletB = openWallet('usr_B');
    await repo.save(walletA);
    await repo.save(walletB);

    const result = await useCase.execute({ walletId: walletA.id.value });
    expect(result.value.userId).toBe('usr_A');
    expect(result.value.walletId).toBe(walletA.id.value);
  });
});

// ─── Response DTO shape ───────────────────────────────────────────────────────

describe('response DTO shape', () => {
  it('should include all expected fields', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    const dto = result.value;

    expect(typeof dto.walletId).toBe('string');
    expect(typeof dto.userId).toBe('string');
    expect(typeof dto.currency).toBe('string');
    expect(typeof dto.status).toBe('string');
    expect(typeof dto.availableBalance).toBe('number');
    expect(typeof dto.reservedBalance).toBe('number');
    expect(typeof dto.totalBalance).toBe('number');
    expect(typeof dto.createdAt).toBe('string');
    expect(typeof dto.updatedAt).toBe('string');
  });

  it('should not expose internal fields (version, reservations)', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({ walletId: wallet.id.value });
    const dto = result.value as unknown as Record<string, unknown>;

    expect(dto['version']).toBeUndefined();
    expect(dto['reservations']).toBeUndefined();
    expect(dto['_balance']).toBeUndefined();
  });
});

// ─── GetWalletBalanceRequestSchema validation ─────────────────────────────────

describe('GetWalletBalanceRequestSchema validation', () => {
  it('should pass for a valid UUID v4', () => {
    const result = GetWalletBalanceRequestSchema.safeParse({
      walletId: '550e8400-e29b-41d4-a716-446655440000',
    });
    expect(result.success).toBe(true);
  });

  it('should fail when walletId is missing', () => {
    const result = GetWalletBalanceRequestSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('should fail when walletId is not a UUID', () => {
    const result = GetWalletBalanceRequestSchema.safeParse({ walletId: 'not-a-uuid' });
    expect(result.success).toBe(false);
  });

  it('should fail when walletId is an empty string', () => {
    const result = GetWalletBalanceRequestSchema.safeParse({ walletId: '' });
    expect(result.success).toBe(false);
  });

  it('should produce a fieldError on walletId when invalid', () => {
    const result = GetWalletBalanceRequestSchema.safeParse({ walletId: 'bad' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors['walletId']).toBeDefined();
    }
  });
});
