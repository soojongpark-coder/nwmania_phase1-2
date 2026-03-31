/**
 * ReleaseReservedWalletAmountUseCase — unit tests.
 *
 * Uses InMemoryWalletRepository as the repository double.
 * No DB, no HTTP, no event bus.
 *
 * Covers:
 *   1. Release success — happy path, correct DTO shape, balance changes.
 *   2. Invalid repeated release — double-release returns ReservationNotActiveException.
 *   3. Release after commit — returns ReservationNotActiveException.
 *   4. Wallet not found — returns NotFoundException.
 *   5. Reservation not found — returns NotFoundException.
 *   6. Audit trail — ledger entry recorded after release.
 *   7. Request schema validation.
 */
import { ReleaseReservedWalletAmountUseCase } from './ReleaseReservedWalletAmountUseCase';
import { ReserveWalletAmountUseCase } from './ReserveWalletAmountUseCase';
import { CommitReservedWalletAmountUseCase } from './CommitReservedWalletAmountUseCase';
import { ReleaseReservedWalletAmountRequestSchema } from '../dtos/ReleaseReservedWalletAmountRequest.dto';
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
let useCase: ReleaseReservedWalletAmountUseCase;

beforeEach(() => {
  repo    = new InMemoryWalletRepository();
  useCase = new ReleaseReservedWalletAmountUseCase(repo);
});

// ─── Release success ──────────────────────────────────────────────────────────

describe('release success', () => {
  it('should return a success result', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isSuccess).toBe(true);
  });

  it('should return RELEASED status', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.status).toBe(ReservationStatus.RELEASED);
  });

  it('should return the correct reservationId and walletId', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.reservationId).toBe(reservationId);
    expect(result.value.walletId).toBe(walletId);
  });

  it('should return releasedAt as an ISO string', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.releasedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(() => new Date(result.value.releasedAt)).not.toThrow();
  });

  it('should return the correct amount and currency', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.amount).toBe(10_000);
    expect(result.value.currency).toBe('KRW');
  });

  it('should return reserved balance decreased by reservation amount', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.reservedBalanceAfter).toBe(0);
  });

  it('should return available balance increased by reservation amount', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    // 50k funded, 10k reserved → available was 40k → after release: 50k
    expect(result.value.availableBalanceAfter).toBe(50_000);
  });

  it('availableBalanceAfter + reservedBalanceAfter should equal original total', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.value.availableBalanceAfter + result.value.reservedBalanceAfter).toBe(50_000);
  });

  it('should persist the RELEASED status in the store', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const wallet = openWallet(); // dummy — we just need the ID
    void wallet;
    // Find wallet through its stored data
    const allWallets = Array.from(repo['_store'].values());
    const snapshot = allWallets.find((s) => s.id === walletId)!;
    const res = snapshot.reservations.find((r) => r.id === reservationId)!;
    expect(res.status).toBe(ReservationStatus.RELEASED);
  });

  it('should make the released funds available for new reservations', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 50_000);
    // All funds are reserved; new reservation would fail
    await useCase.execute({ walletId, reservationId });

    // Now all 50k is available again — a new reservation should succeed
    const reserveUseCase = new ReserveWalletAmountUseCase(repo);
    const result = await reserveUseCase.execute({
      walletId,
      amount:        30_000,
      currency:      'KRW',
      referenceId:   'trd_new',
      referenceType: 'trade',
    });

    expect(result.isSuccess).toBe(true);
  });
});

// ─── Double-release prevention ────────────────────────────────────────────────

describe('invalid repeated release (double-release)', () => {
  it('should return a failure result on second release', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isFailure).toBe(true);
  });

  it('should return ReservationNotActiveException on double-release', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.error).toBeInstanceOf(ReservationNotActiveException);
  });

  it('should return httpStatus 409 on double-release', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect((result.error as ReservationNotActiveException).httpStatus).toBe(409);
  });

  it('error message should include RELEASED status for double-release', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId });

    const result = await useCase.execute({ walletId, reservationId });
    expect(result.error.message).toContain(ReservationStatus.RELEASED);
  });

  it('should not change balances on double-release attempt', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);

    // First release: funds return to available
    await useCase.execute({ walletId, reservationId });

    const snapshot1 = Array.from(repo['_store'].values()).find((s) => s.id === walletId)!;
    const available1 = snapshot1.availableBalance;
    const reserved1  = snapshot1.reservedBalance;

    // Second release (fails): balances should be unchanged
    await useCase.execute({ walletId, reservationId });

    const snapshot2 = Array.from(repo['_store'].values()).find((s) => s.id === walletId)!;
    expect(snapshot2.availableBalance).toBe(available1);
    expect(snapshot2.reservedBalance).toBe(reserved1);
  });
});

// ─── Release after commit ─────────────────────────────────────────────────────

describe('release after commit', () => {
  it('should return ReservationNotActiveException when releasing an already-committed reservation', async () => {
    const { walletId, reservationId } = await setupReservation(repo);

    // Commit first
    const commitUseCase = new CommitReservedWalletAmountUseCase(repo);
    await commitUseCase.execute({ walletId, reservationId });

    // Now try to release — should fail
    const result = await useCase.execute({ walletId, reservationId });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ReservationNotActiveException);
    expect(result.error.message).toContain(ReservationStatus.SETTLED);
  });

  it('should not return funds to available balance after failed release', async () => {
    const { walletId, reservationId } = await setupReservation(repo, 10_000);

    // Commit: available stays at 40k, reserved goes to 0
    const commitUseCase = new CommitReservedWalletAmountUseCase(repo);
    await commitUseCase.execute({ walletId, reservationId });

    // Attempt release (fails)
    await useCase.execute({ walletId, reservationId });

    // Balances should remain as after commit
    const snapshot = Array.from(repo['_store'].values()).find((s) => s.id === walletId)!;
    expect(snapshot.availableBalance).toBe(40_000);
    expect(snapshot.reservedBalance).toBe(0);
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
    expect(result.error.message).toContain('nonexistent-reservation');
  });
});

// ─── Audit trail ──────────────────────────────────────────────────────────────

describe('audit trail', () => {
  it('should produce a ledger entry for the release', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    const ledgerSizeBefore = repo.ledgerSize;

    await useCase.execute({ walletId, reservationId });

    expect(repo.ledgerSize).toBe(ledgerSizeBefore + 1);
  });

  it('should not produce a ledger entry when release fails', async () => {
    const { walletId, reservationId } = await setupReservation(repo);
    await useCase.execute({ walletId, reservationId }); // first release succeeds

    const ledgerSizeBefore = repo.ledgerSize;
    await useCase.execute({ walletId, reservationId }); // second fails

    expect(repo.ledgerSize).toBe(ledgerSizeBefore);
  });

  it('three-step audit trail: reserve → commit → release (on a different reservation)', async () => {
    const wallet = openWallet();
    await repo.save(wallet);
    const loaded = await repo.findById(wallet.id);
    loaded!.credit(KRW(100_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
    await repo.save(loaded!);

    const reserveUseCase = new ReserveWalletAmountUseCase(repo);
    const commitUseCase  = new CommitReservedWalletAmountUseCase(repo);

    const r1 = await reserveUseCase.execute({ walletId: wallet.id.value, amount: 20_000, currency: 'KRW', referenceId: 'trd_1', referenceType: 'trade' });
    const r2 = await reserveUseCase.execute({ walletId: wallet.id.value, amount: 30_000, currency: 'KRW', referenceId: 'trd_2', referenceType: 'trade' });

    await commitUseCase.execute({ walletId: wallet.id.value, reservationId: r1.value.reservationId });
    await useCase.execute({ walletId: wallet.id.value, reservationId: r2.value.reservationId });

    // 1 credit + 2 reserves + 1 commit + 1 release = 5 ledger entries
    expect(repo.ledgerSize).toBe(5);
  });
});

// ─── Request schema validation ────────────────────────────────────────────────

describe('ReleaseReservedWalletAmountRequestSchema validation', () => {
  const VALID = {
    walletId:      '550e8400-e29b-41d4-a716-446655440000',
    reservationId: 'res-abc-123',
  };

  it('should pass for a valid request', () => {
    expect(ReleaseReservedWalletAmountRequestSchema.safeParse(VALID).success).toBe(true);
  });

  it('should fail when walletId is missing', () => {
    const { walletId: _omit, ...rest } = VALID;
    expect(ReleaseReservedWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when walletId is not a UUID', () => {
    expect(ReleaseReservedWalletAmountRequestSchema.safeParse({ ...VALID, walletId: 'bad' }).success).toBe(false);
  });

  it('should fail when reservationId is missing', () => {
    const { reservationId: _omit, ...rest } = VALID;
    expect(ReleaseReservedWalletAmountRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('should fail when reservationId is empty', () => {
    expect(ReleaseReservedWalletAmountRequestSchema.safeParse({ ...VALID, reservationId: '' }).success).toBe(false);
  });
});
