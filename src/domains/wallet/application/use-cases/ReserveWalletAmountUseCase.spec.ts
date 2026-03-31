/**
 * ReserveWalletAmountUseCase — unit tests.
 *
 * Uses InMemoryWalletRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Reserve success — happy path, correct DTO shape, balance changes.
 *   2. Insufficient balance — returns InsufficientFundsException.
 *   3. Wallet not found — returns NotFoundException.
 *   4. Frozen / closed wallet — returns WalletNotOperableException.
 *   5. Duplicate reference guard — returns DuplicateReservationReferenceException.
 *   6. Audit trail — ledger entry recorded after reserve.
 *   7. Request schema validation — malformed inputs rejected.
 */
import { ReserveWalletAmountUseCase } from './ReserveWalletAmountUseCase';
import { ReserveWalletAmountRequestSchema } from '../dtos/ReserveWalletAmountRequest.dto';
import { InMemoryWalletRepository } from '../../infrastructure/persistence/InMemoryWalletRepository';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';
import { Money } from '../../domain/value-objects/Money.vo';
import { WalletId } from '../../domain/value-objects/WalletId.vo';
import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { InsufficientFundsException } from '../../domain/exceptions/InsufficientFundsException';
import { WalletNotOperableException } from '../../domain/exceptions/WalletNotOperableException';
import {
  DuplicateReservationReferenceException,
} from '../exceptions/WalletApplicationExceptions';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID = 'corr-test';
const KRW = (n: number) => Money.of(n, 'KRW');

function openWallet(userId = 'usr_1', currency = 'KRW'): WalletAccount {
  const w = WalletAccount.open({ userId, currency, correlationId: CID });
  w.pullDomainEvents();
  return w;
}

const BASE_REQUEST = {
  walletId:      '', // filled per test
  amount:        10_000,
  currency:      'KRW',
  referenceId:   'trd_abc',
  referenceType: 'trade',
} as const;

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletRepository;
let useCase: ReserveWalletAmountUseCase;

beforeEach(() => {
  repo    = new InMemoryWalletRepository();
  useCase = new ReserveWalletAmountUseCase(repo);
});

// ─── Reserve success ──────────────────────────────────────────────────────────

describe('reserve success', () => {
  async function reserveOnFundedWallet(amount = 10_000) {
    const wallet = openWallet();
    await repo.save(wallet);

    // Fund the wallet first
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    return useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount });
  }

  it('should return a success result', async () => {
    const result = await reserveOnFundedWallet();
    expect(result.isSuccess).toBe(true);
  });

  it('should return a reservationId (UUID string)', async () => {
    const result = await reserveOnFundedWallet();
    expect(typeof result.value.reservationId).toBe('string');
    expect(result.value.reservationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('should return ACTIVE status', async () => {
    const result = await reserveOnFundedWallet();
    expect(result.value.status).toBe(ReservationStatus.ACTIVE);
  });

  it('should return correct availableBalanceAfter and reservedBalanceAfter', async () => {
    const result = await reserveOnFundedWallet(10_000);
    expect(result.value.availableBalanceAfter).toBe(40_000); // 50k - 10k
    expect(result.value.reservedBalanceAfter).toBe(10_000);
  });

  it('should return the correct referenceId and referenceType', async () => {
    const result = await reserveOnFundedWallet();
    expect(result.value.referenceId).toBe('trd_abc');
    expect(result.value.referenceType).toBe('trade');
  });

  it('should return reservedAt as an ISO string', async () => {
    const result = await reserveOnFundedWallet();
    expect(result.value.reservedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.reservedAt)).not.toThrow();
  });

  it('should return null for expiresAt when not provided', async () => {
    const result = await reserveOnFundedWallet();
    expect(result.value.expiresAt).toBeNull();
  });

  it('should return expiresAt as ISO string when provided', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      expiresAt: futureIso,
    });

    expect(result.value.expiresAt).not.toBeNull();
    expect(() => new Date(result.value.expiresAt!)).not.toThrow();
  });

  it('should persist the reservation in the wallet store', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
    });

    const reloaded = await repo.findById(wallet.id);
    expect(reloaded!.activeReservations).toHaveLength(1);
    expect(reloaded!.activeReservations[0].id).toBe(result.value.reservationId);
  });

  it('should reduce available balance in the stored wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 15_000 });

    const reloaded = await repo.findById(wallet.id);
    expect(reloaded!.balance.available.amount).toBe(35_000);
    expect(reloaded!.balance.reserved.amount).toBe(15_000);
  });
});

// ─── Insufficient balance ─────────────────────────────────────────────────────

describe('insufficient balance', () => {
  it('should return a failure result when available < requested amount', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 10_000, // more than the 5_000 available
    });

    expect(result.isFailure).toBe(true);
  });

  it('should return InsufficientFundsException', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(5_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 10_000,
    });

    expect(result.error).toBeInstanceOf(InsufficientFundsException);
  });

  it('should return httpStatus 422 for insufficient funds', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 1, // zero balance
    });

    expect((result.error as InsufficientFundsException).httpStatus).toBe(422);
  });

  it('should fail when wallet has zero balance', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 1,
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientFundsException);
  });

  it('should fail when requested amount exceeds available (not total) balance', async () => {
    // Fund 50k, reserve 40k, then try to reserve another 20k (available is only 10k)
    const wallet = openWallet();
    await repo.save(wallet);

    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    // First reservation: 40k
    await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 40_000,
      referenceId: 'trd_1',
    });

    // Second reservation: 20k — should fail (only 10k available)
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 20_000,
      referenceId: 'trd_2',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientFundsException);
  });

  it('should not modify the wallet when reservation fails', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 1,
    });

    const reloaded = await repo.findById(wallet.id);
    expect(reloaded!.balance.available.isZero).toBe(true);
    expect(reloaded!.activeReservations).toHaveLength(0);
  });
});

// ─── Wallet not found ─────────────────────────────────────────────────────────

describe('wallet not found', () => {
  it('should return a failure result for an unknown walletId', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.isFailure).toBe(true);
  });

  it('should return NotFoundException', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('should return httpStatus 404', async () => {
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: '00000000-0000-4000-8000-000000000000',
    });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });
});

// ─── Frozen / closed wallet ───────────────────────────────────────────────────

describe('wallet not operable', () => {
  it('should fail with WalletNotOperableException on a FROZEN wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    loaded!.freeze('risk', CID);
    await repo.save(loaded!);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WalletNotOperableException);
    expect((result.error as WalletNotOperableException).httpStatus).toBe(422);
  });

  it('should fail with WalletNotOperableException on a CLOSED wallet', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const loaded = await repo.findById(wallet.id);
    loaded!.close(CID); // zero balance, no reservations
    await repo.save(loaded!);

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WalletNotOperableException);
  });
});

// ─── Duplicate reference guard ────────────────────────────────────────────────

describe('duplicate reservation reference', () => {
  it('should fail if an ACTIVE reservation for the same reference already exists', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    // First reservation succeeds
    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 10_000 });

    // Second reservation for same referenceId + referenceType should fail
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 5_000,
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(DuplicateReservationReferenceException);
    expect((result.error as DuplicateReservationReferenceException).httpStatus).toBe(409);
  });

  it('should succeed for the same referenceId with a different referenceType', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 10_000, referenceType: 'trade' });

    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 5_000,
      referenceType: 'order', // different type — allowed
    });

    expect(result.isSuccess).toBe(true);
  });

  it('should allow a new reservation for the same reference after the old one is released', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const w1 = await repo.findById(wallet.id);
    w1!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(w1!);

    // Create first reservation
    const firstResult = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 10_000,
    });

    // Release it via the aggregate directly
    const w2 = await repo.findById(wallet.id);
    w2!.releaseReservation(firstResult.value.reservationId, CID);
    await repo.save(w2!);

    // Now a new reservation for the same reference should succeed
    const result = await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 10_000,
    });

    expect(result.isSuccess).toBe(true);
  });

  it('error message should include the conflicting reservationId', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const first = await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 10_000 });
    const second = await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 5_000 });

    expect(second.error.message).toContain(first.value.reservationId);
  });
});

// ─── Audit trail ──────────────────────────────────────────────────────────────

describe('audit trail', () => {
  it('should produce exactly one ledger entry per reservation', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value });

    // 1 ledger entry for the credit + 1 for the reservation = 2 total
    expect(repo.ledgerSize).toBe(2);
  });

  it('should produce a ledger entry for each successful reservation', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 10_000, referenceId: 'trd_1' });
    await useCase.execute({ ...BASE_REQUEST, walletId: wallet.id.value, amount: 10_000, referenceId: 'trd_2' });

    // 1 credit + 2 reservations
    expect(repo.ledgerSize).toBe(3);
  });

  it('should not produce a ledger entry when reservation fails', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    await useCase.execute({
      ...BASE_REQUEST,
      walletId: wallet.id.value,
      amount: 1, // zero balance → fails
    });

    expect(repo.ledgerSize).toBe(0);
  });
});

// ─── Request schema validation ────────────────────────────────────────────────

describe('ReserveWalletAmountRequestSchema validation', () => {
  const VALID = {
    walletId:      '550e8400-e29b-41d4-a716-446655440000',
    amount:        10_000,
    currency:      'KRW',
    referenceId:   'trd_abc',
    referenceType: 'trade',
  };

  it('should pass for a valid request', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse(VALID).success).toBe(true);
  });

  it('should fail when walletId is missing', () => {
    const { walletId: _omit, ...rest } = VALID;
    expect(ReserveWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when walletId is not a UUID', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, walletId: 'bad' }).success).toBe(false);
  });

  it('should fail when amount is missing', () => {
    const { amount: _omit, ...rest } = VALID;
    expect(ReserveWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when amount is zero', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, amount: 0 }).success).toBe(false);
  });

  it('should fail when amount is negative', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, amount: -1 }).success).toBe(false);
  });

  it('should fail when amount is a float', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, amount: 1.5 }).success).toBe(false);
  });

  it('should fail when currency is empty', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, currency: '' }).success).toBe(false);
  });

  it('should fail when referenceId is empty', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, referenceId: '' }).success).toBe(false);
  });

  it('should fail when referenceType is empty', () => {
    expect(ReserveWalletAmountRequestSchema.safeParse({ ...VALID, referenceType: '' }).success).toBe(false);
  });

  it('should fail when expiresAt is not a valid ISO datetime', () => {
    expect(
      ReserveWalletAmountRequestSchema.safeParse({ ...VALID, expiresAt: 'not-a-date' }).success,
    ).toBe(false);
  });

  it('should accept a valid expiresAt', () => {
    expect(
      ReserveWalletAmountRequestSchema.safeParse({
        ...VALID,
        expiresAt: new Date().toISOString(),
      }).success,
    ).toBe(true);
  });
});
