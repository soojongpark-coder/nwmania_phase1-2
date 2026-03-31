/**
 * CommitReservedWalletAmountUseCase — unit tests.
 *
 * Uses InMemoryWalletRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Commit success — happy path, correct DTO shape, balance changes.
 *   2. Invalid repeated commit — double-commit returns ReservationNotActiveException.
 *   3. Commit after release — returns ReservationNotActiveException.
 *   4. Wallet not found — returns NotFoundException.
 *   5. Reservation not found — returns NotFoundException.
 *   6. Audit trail — ledger entry recorded after commit.
 *   7. Request schema validation.
 */
import { CommitReservedWalletAmountUseCase } from './CommitReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from './ReserveWalletAmountUseCase';
import { CommitReservedWalletAmountRequestSchema } from '../dtos/CommitReservedWalletAmountRequest.dto';
import { InMemoryWalletRepository } from '../../infrastructure/persistence/InMemoryWalletRepository';
import { WalletAccount } from '../../domain/entities/WalletAccount.entity';
import { Money } from '../../domain/value-objects/Money.vo';
import { ReservationStatus } from '../../domain/enums/ReservationStatus.enum';
import { NotFoundException } from '../../../../shared/domain/exceptions/ApplicationException';
import { ReservationNotActiveException } from '../exceptions/WalletApplicationExceptions';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CID = 'corr-test';
const KRW = (n: number) => Money.of(n, 'KRW');

function openWallet(userId = 'usr_1', currency = 'KRW'): WalletAccount {
  const w = WalletAccount.open({ userId, currency, correlationId: CID });
  w.pullDomainEvents();
  return w;
}

/** Create a funded wallet, reserve funds, return { walletId, reservationId }. */
async function setupReservation(
  repo: InMemoryWalletRepository,
  reserveAmount = 10_000,
): Promise<{ walletId: string; reservationId: string }> {
  const wallet = openWallet();
  await repo.save(wallet);

  const loaded = await repo.findById(wallet.id);
  loaded!.credit(KRW(50_000), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);
  await repo.save(loaded!);

  const reserveUseCase = new ReserveWalletAmountUseCase(repo);
  const reserved = await reserveUseCase.execute({
    walletId:      wallet.id.value,
    amount:        reserveAmount,
    currency:      'KRW',
    referenceId:   'trd_abc',
    referenceType: 'trade',
  });

  return {
    walletId:      wallet.id.value,
    reservationId: reserved.value.reservationId,
  };
}

// ─── Setup ────────────────────────────────────────────────────────────────────

let repo: InMemoryWalletRepository;
let useCase: CommitReservedWalletAmountUseCase;

beforeEach(() => {
  repo    = new InMemoryWalletRepository();
  useCase = new CommitReservedWalletAmountUseCase(repo);
});

// ─── Commit success ───────────────────────────────────────────────────────────

describe('commit success', () => {
  it('should return a success result', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isSuccess).toBe(true);
  });

  it('should return SETTLED status', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.status).toBe(ReservationStatus.SETTLED);
  });

  it('should return the correct reservationId and walletId', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.reservationId).toBe(reservationId);
    expect(result.value.walletId).toBe(walletId);
  });

  it('should return settledAt as an ISO string', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.settledAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.settledAt)).not.toThrow();
  });

  it('should decrease reservedBalance by the reservation amount', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    // 50k funded, 10k reserved → commit → reserved = 0
    expect(result.value.reservedBalanceAfter).toBe(0);
  });

  it('should NOT change the available balance on commit (funds leave wallet)', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    // 50k funded, 10k reserved → available was 40k → commit does not change available
    expect(result.value.availableBalanceAfter).toBe(40_000);
  });

  it('should return the correct amount and currency', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.amount).toBe(10_000);
    expect(result.value.currency).toBe('KRW');
  });

  it('should persist the SETTLED status in the store', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const wallet = await repo.findById({ value: walletId } as never);
    // Use WalletId correctly via the repo
    const reloaded = await repo.findById(
      (await repo.findById({ value: walletId } as never))!.id,
    );
    const res = reloaded!.allReservations.find((r) => r.id === reservationId)!;
    expect(res.status).toBe(ReservationStatus.SETTLED);
    void wallet;
  });
});

// ─── Double-commit prevention ─────────────────────────────────────────────────

describe('invalid repeated commit (double-commit)', () => {
  it('should return a failure result on second commit', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isFailure).toBe(true);
  });

  it('should return ReservationNotActiveException on double-commit', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.error).toBeInstanceOf(ReservationNotActiveException);
  });

  it('should return httpStatus 409 on double-commit', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect((result.error as ReservationNotActiveException).httpStatus).toBe(409);
  });

  it('error message should include SETTLED status for double-commit', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.error.message).toContain(ReservationStatus.SETTLED);
  });

  it('should not change balances on double-commit attempt', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);

    // First commit: reserved goes from 10k to 0
    await useCase.execute({ walletId, reservationId });

    // Second commit: should fail, balances unchanged
    await useCase.execute({ walletId, reservationId });

    // Load wallet directly to check stored balances
    const walletIdVo = (await repo.findById({ value: walletId } as never))!.id;
    const reloaded = await repo.findById(walletIdVo);
    expect(reloaded!.balance.reserved.isZero).toBe(true);
    expect(reloaded!.balance.available.amount).toBe(40_000);
  });
});

// ─── Commit after release ─────────────────────────────────────────────────────

describe('commit after release', () => {
  it('should return ReservationNotActiveException when committing an already-released reservation', async () => {
    const { walletId, reservationId } = await setupReservation(repo);

    // Release first
    const loaded = await repo.findById({ value: walletId } as never);
    const walletIdVo = loaded!.id;
    const w = await repo.findById(walletIdVo);
    w!.releaseReservation(reservationId, CID);
    await repo.save(w!);

    // Now try to commit — should fail
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ReservationNotActiveException);
    expect(result.error.message).toContain(ReservationStatus.RELEASED);
  });
});

// ─── Wallet not found ─────────────────────────────────────────────────────────

describe('wallet not found', () => {
  it('should return NotFoundException for unknown walletId', async () => {
    const result = await useCase.execute({
      walletId:      '00000000-0000-4000-8000-000000000000',
      reservationId: 'res-1',
    });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });
});

// ─── Reservation not found ────────────────────────────────────────────────────

describe('reservation not found', () => {
  it('should return NotFoundException for unknown reservationId', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({
      walletId:      wallet.id.value,
      reservationId: 'nonexistent-reservation',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });

  it('error message should include the reservation ID', async () => {
    const wallet = openWallet();
    await repo.save(wallet);

    const result = await useCase.execute({
      walletId:      wallet.id.value,
      reservationId: 'res-does-not-exist',
    });

    expect(result.error.message).toContain('res-does-not-exist');
  });
});

// ─── Audit trail ──────────────────────────────────────────────────────────────

describe('audit trail', () => {
  it('should produce a ledger entry for the commit', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const ledgerSizeBefore = repo.ledgerSize; // credit + reservation entries

    await useCase.execute({ walletId, reservationId });

    expect(repo.ledgerSize).toBe(ledgerSizeBefore + 1);
  });

  it('should not produce a ledger entry when commit fails', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId }); // first commit

    const ledgerSizeBefore = repo.ledgerSize;
    await useCase.execute({ walletId, reservationId }); // second (fails)

    expect(repo.ledgerSize).toBe(ledgerSizeBefore);
  });
});

// ─── Request schema validation ────────────────────────────────────────────────

describe('CommitReservedWalletAmountRequestSchema validation', () => {
  const VALID = {
    walletId:      '550e8400-e29b-41d4-a716-446655440000',
    reservationId: 'res-abc-123',
  };

  it('should pass for a valid request', () => {
    expect(CommitReservedWalletAmountRequestSchema.safeParse(VALID).success).toBe(true);
  });

  it('should fail when walletId is missing', () => {
    const { walletId: _omit, ...rest } = VALID;
    expect(CommitReservedWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when walletId is not a UUID', () => {
    expect(CommitReservedWalletAmountRequestSchema.safeParse({ ...VALID, walletId: 'bad' }).success).toBe(false);
  });

  it('should fail when reservationId is missing', () => {
    const { reservationId: _omit, ...rest } = VALID;
    expect(CommitReservedWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when reservationId is empty', () => {
    expect(CommitReservedWalletAmountRequestSchema.safeParse({ ...VALID, reservationId: '' }).success).toBe(false);
  });
});
