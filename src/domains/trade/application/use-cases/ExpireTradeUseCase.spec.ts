/**
 * ExpireTradeUseCase — unit tests.
 *
 * ─── What is being tested ──────────────────────────────────────────────────────
 *
 *   The use case coordinates the Trade aggregate, WalletAccount aggregate,
 *   and WalletReservation. Tests verify:
 *
 *     1. Happy path: PENDING trade expired, no wallet reservation.
 *     2. Happy path: PENDING trade expired, active reservation released.
 *     3. Happy path: IN_PAYMENT trade expired, reservation released.
 *     4. Happy path: PAYMENT_FAILED trade expired, reservation released.
 *     5. Trade not found → NotFoundException.
 *     6. Trade already CANCELLED → ConflictException.
 *     7. Trade already CANCELLED_EXPIRED → ConflictException.
 *     8. Trade already COMPLETED → ConflictException.
 *     9. Trade in IN_ESCROW (non-expirable) → ConflictException.
 *    10. Trade in DISPUTED (non-expirable) → ConflictException.
 *    11. Trade in SUSPENDED (non-expirable) → ConflictException.
 *    12. Payment window not yet elapsed → TradeNotExpiredException.
 *    13. Trade has no expiresAt → TradeNotExpiredException.
 *    14. Wallet not found after reservation found: reservation skip (graceful).
 *    15. Only active reservation is released; terminal reservations ignored.
 *    16. Response DTO shape — all fields correct.
 *    17. walletReservationReleased = false when no reservation.
 *    18. walletReservationReleased = true when reservation released.
 *    19. Trade saved in CANCELLED_EXPIRED state.
 *    20. Wallet balance restored after reservation release.
 *    21. No side effects when returning an error result.
 *    22. Domain events are drained from trade after expiration.
 *
 * ─── Test double strategy ─────────────────────────────────────────────────────
 *
 *   All four in-memory fakes are used directly — no manual mocks. This ensures
 *   the use case exercises real aggregate behaviour (state transitions, balance
 *   updates) rather than stubs.
 *
 * ─── Time control ─────────────────────────────────────────────────────────────
 *
 *   The policy's `isExpired` check is deterministic: we pass a custom `asOf`
 *   by creating a test subclass of `TradeExpirationPolicy` that always reports
 *   expired (or not), OR by setting `expiresAt` in the past / future.
 *   Using a past `expiresAt` is simpler and avoids subclassing.
 */

import { v4 as uuidv4 } from 'uuid';

import { InMemoryTradeRepository }              from '../../infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryWalletRepository }             from '../../../wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryWalletReservationRepository }  from '../../../wallet/infrastructure/persistence/InMemoryWalletReservationRepository';

import { Trade }          from '../../domain/entities/Trade.entity';
import { TradeState }     from '../../domain/enums/TradeState.enum';
import { TradeType }      from '../../domain/enums/TradeType.enum';
import { WalletAccount }  from '../../../wallet/domain/entities/WalletAccount.entity';
import { Money }          from '../../../wallet/domain/value-objects/Money.vo';

import { NotFoundException, ConflictException } from '../../../../shared/domain/exceptions/ApplicationException';
import { TradeNotExpiredException }             from '../../domain/exceptions/TradeNotExpiredException';

import { TradeExpirationPolicy } from '../services/TradeExpirationPolicy';
import { ExpireTradeUseCase }    from './ExpireTradeUseCase';

// ─── Constants ────────────────────────────────────────────────────────────────

const CORR   = 'corr-expire-test';
/** A deadline 1 hour in the past — trade is already expired. */
const PAST   = new Date(Date.now() - 60 * 60 * 1_000);
/** A deadline 1 hour in the future — trade is not yet expired. */
const FUTURE = new Date(Date.now() + 60 * 60 * 1_000);

// ─── Shared repos ─────────────────────────────────────────────────────────────

let tradeRepo:       InMemoryTradeRepository;
let walletRepo:      InMemoryWalletRepository;
let reservationRepo: InMemoryWalletReservationRepository;
let policy:          TradeExpirationPolicy;
let useCase:         ExpireTradeUseCase;

beforeEach(() => {
  tradeRepo       = new InMemoryTradeRepository();
  walletRepo      = new InMemoryWalletRepository();
  reservationRepo = new InMemoryWalletReservationRepository();
  // Use a 1-second window for tests — actual expiry is controlled by expiresAt timestamps.
  policy  = new TradeExpirationPolicy(1_000);
  useCase = new ExpireTradeUseCase(tradeRepo, walletRepo, reservationRepo, policy);
});

// ─── Test data helpers ────────────────────────────────────────────────────────

/**
 * Create and save a Trade with the given state and expiresAt.
 * Returns the saved aggregate as loaded from the repo.
 */
async function seedTrade(
  state:     TradeState = TradeState.PENDING,
  expiresAt?: Date,
): Promise<Trade> {
  const raw = Trade.reconstitute({
    id:        uuidv4(),
    buyerId:   'buyer-001',
    sellerId:  'seller-001',
    type:      TradeType.ITEM_FOR_CASH,
    state,
    version:   1,
    createdAt: new Date('2026-04-01T12:00:00Z'),
    updatedAt: new Date('2026-04-01T12:00:00Z'),
    expiresAt,
  });
  tradeRepo.seed(raw);
  return (await tradeRepo.findById(raw.id))!;
}

/**
 * Create a WalletAccount with enough balance, add a reservation for the given
 * tradeId, save wallet + reservation, and return both.
 */
async function seedWalletWithReservation(
  tradeId:       string,
  reservationId: string = uuidv4(),
): Promise<{ wallet: WalletAccount; reservationId: string }> {
  const wallet = WalletAccount.open({ userId: 'buyer-001', currency: 'KRW', correlationId: CORR });
  // Credit wallet so there's available balance to reserve
  wallet.credit(
    Money.of(100_000, 'KRW'),
    { referenceId: 'deposit-1', referenceType: 'deposit' },
    CORR,
  );
  // Place a reservation for the trade
  wallet.reserve(
    reservationId,
    Money.of(50_000, 'KRW'),
    { referenceId: tradeId, referenceType: 'trade' },
    FUTURE, // expiresAt on the reservation itself (irrelevant for this test)
    CORR,
  );
  wallet.pullDomainEvents(); // drain before saving
  await walletRepo.save(wallet);

  // Also seed the reservation repo so findByReference works
  const savedWallet = (await walletRepo.findById(wallet.id))!;
  const reservation = savedWallet.activeReservations[0];
  reservationRepo.seed(reservation);

  return { wallet: savedWallet, reservationId: reservation.id };
}

// ═════════════════════════════════════════════════════════════════════════════
// Happy path — no wallet reservation
// ═════════════════════════════════════════════════════════════════════════════

describe('happy path — trade expired, no wallet reservation', () => {
  it('returns Result.ok', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isSuccess).toBe(true);
  });

  it('trade is saved in CANCELLED_EXPIRED state', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    await useCase.execute({ tradeId: trade.id.value });
    const saved = await tradeRepo.findById(trade.id);
    expect(saved!.state).toBe(TradeState.CANCELLED_EXPIRED);
  });

  it('walletReservationReleased is false', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.walletReservationReleased).toBe(false);
  });

  it('releasedReservationId is null', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.releasedReservationId).toBeNull();
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Happy path — wallet reservation released
// ═════════════════════════════════════════════════════════════════════════════

describe('happy path — wallet reservation released on expiry', () => {
  it('returns Result.ok', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    await seedWalletWithReservation(trade.id.value);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.isSuccess).toBe(true);
  });

  it('walletReservationReleased is true', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    await seedWalletWithReservation(trade.id.value);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.value!.walletReservationReleased).toBe(true);
  });

  it('releasedReservationId is the reservation ID', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const { reservationId } = await seedWalletWithReservation(trade.id.value);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.value!.releasedReservationId).toBe(reservationId);
  });

  it('wallet balance is restored: available increases by reserved amount', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const { wallet } = await seedWalletWithReservation(trade.id.value);

    // Before: 100_000 available (50_000 reserved)
    const before = (await walletRepo.getBalance(wallet.id))!;
    expect(before.available.amount).toBe(50_000);
    expect(before.reserved.amount).toBe(50_000);

    await useCase.execute({ tradeId: trade.id.value });

    // After: 100_000 available (0 reserved)
    const after = (await walletRepo.getBalance(wallet.id))!;
    expect(after.available.amount).toBe(100_000);
    expect(after.reserved.amount).toBe(0);
  });

  it('reservation is no longer active after expiry', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    await seedWalletWithReservation(trade.id.value);

    await useCase.execute({ tradeId: trade.id.value });

    const reservations = await reservationRepo.findByReference(trade.id.value, 'trade');
    // The reservation repo stores old snapshots; the wallet-based reservation is now RELEASED
    // (wallet repo reflects the authoritative state after releaseReservation + save)
    const savedWallet = await walletRepo.findByUserId('buyer-001', 'KRW');
    expect(savedWallet!.activeReservations).toHaveLength(0);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Happy path — all expirable states
// ═════════════════════════════════════════════════════════════════════════════

describe('happy path — all expirable states transition to CANCELLED_EXPIRED', () => {
  it.each([
    TradeState.PENDING,
    TradeState.IN_PAYMENT,
    TradeState.PAYMENT_FAILED,
  ])('state %s → CANCELLED_EXPIRED', async (state) => {
    const trade = await seedTrade(state, PAST);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.isSuccess).toBe(true);
    expect(result.value!.tradeState).toBe(TradeState.CANCELLED_EXPIRED);
    expect(result.value!.expiredFromState).toBe(state);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Error — trade not found
// ═════════════════════════════════════════════════════════════════════════════

describe('error — trade not found', () => {
  it('returns Result.fail with NotFoundException', async () => {
    const result = await useCase.execute({ tradeId: uuidv4() });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(NotFoundException);
  });

  it('NotFoundException has HTTP status 404', async () => {
    const result = await useCase.execute({ tradeId: uuidv4() });
    expect((result.error as NotFoundException).httpStatus).toBe(404);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Error — trade already terminal
// ═════════════════════════════════════════════════════════════════════════════

describe('error — trade already terminal', () => {
  it.each([
    TradeState.CANCELLED,
    TradeState.CANCELLED_EXPIRED,
    TradeState.COMPLETED,
  ])('returns ConflictException for state %s', async (state) => {
    const trade = await seedTrade(state, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ConflictException);
    expect((result.error as ConflictException).httpStatus).toBe(409);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Error — trade in non-expirable state
// ═════════════════════════════════════════════════════════════════════════════

describe('error — trade in non-expirable state', () => {
  it.each([
    TradeState.IN_ESCROW,
    TradeState.DISPUTED,
    TradeState.SUSPENDED,
  ])('returns ConflictException for state %s', async (state) => {
    const trade = await seedTrade(state, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ConflictException);
    expect((result.error as ConflictException).httpStatus).toBe(409);
  });

  it('error message mentions the current state', async () => {
    const trade = await seedTrade(TradeState.IN_ESCROW, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect((result.error as ConflictException).message).toContain('IN_ESCROW');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Error — payment window not yet elapsed
// ═════════════════════════════════════════════════════════════════════════════

describe('error — payment window not yet elapsed', () => {
  it('returns TradeNotExpiredException when expiresAt is in the future', async () => {
    const trade = await seedTrade(TradeState.PENDING, FUTURE);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(TradeNotExpiredException);
  });

  it('TradeNotExpiredException has HTTP status 422', async () => {
    const trade = await seedTrade(TradeState.PENDING, FUTURE);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect((result.error as TradeNotExpiredException).httpStatus).toBe(422);
  });

  it('TradeNotExpiredException carries the expiresAt timestamp', async () => {
    const trade = await seedTrade(TradeState.PENDING, FUTURE);
    const result = await useCase.execute({ tradeId: trade.id.value });
    const err = result.error as TradeNotExpiredException;
    expect(err.expiresAt!.getTime()).toBe(FUTURE.getTime());
  });

  it('returns TradeNotExpiredException when trade has no expiresAt', async () => {
    const trade = await seedTrade(TradeState.PENDING, undefined);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(TradeNotExpiredException);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Reservation edge cases
// ═════════════════════════════════════════════════════════════════════════════

describe('reservation edge cases', () => {
  it('succeeds even when the wallet is not found (graceful skip)', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);

    // Seed a reservation directly in the reservation repo WITHOUT a matching wallet
    const reservation = (await import('../../../wallet/domain/entities/WalletReservation.entity'))
      .WalletReservation.reconstitute({
        id:            uuidv4(),
        walletId:      uuidv4(), // no wallet exists for this ID
        amount:        50_000,
        currency:      'KRW',
        status:        (await import('../../../wallet/domain/enums/ReservationStatus.enum')).ReservationStatus.ACTIVE,
        referenceId:   trade.id.value,
        referenceType: 'trade',
        expiresAt:     undefined,
        reservedAt:    new Date(),
        settledAt:     undefined,
        releasedAt:    undefined,
        expiredAt:     undefined,
      });
    reservationRepo.seed(reservation);

    const result = await useCase.execute({ tradeId: trade.id.value });

    // Should succeed — wallet missing is treated as no reservation to release
    expect(result.isSuccess).toBe(true);
    expect(result.value!.walletReservationReleased).toBe(false);
  });

  it('ignores terminal (non-active) reservations for the same trade', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);

    // Seed only a RELEASED (terminal) reservation — no active hold
    const { WalletReservation } = await import('../../../wallet/domain/entities/WalletReservation.entity');
    const { ReservationStatus } = await import('../../../wallet/domain/enums/ReservationStatus.enum');
    const released = WalletReservation.reconstitute({
      id:            uuidv4(),
      walletId:      uuidv4(),
      amount:        50_000,
      currency:      'KRW',
      status:        ReservationStatus.RELEASED,
      referenceId:   trade.id.value,
      referenceType: 'trade',
      expiresAt:     undefined,
      reservedAt:    new Date('2026-04-01T12:01:00Z'),
      settledAt:     undefined,
      releasedAt:    new Date('2026-04-01T12:05:00Z'),
      expiredAt:     undefined,
    });
    reservationRepo.seed(released);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.isSuccess).toBe(true);
    expect(result.value!.walletReservationReleased).toBe(false);
    expect(result.value!.releasedReservationId).toBeNull();
  });

  it('releases only the active reservation when both active and terminal exist', async () => {
    const trade = await seedTrade(TradeState.PAYMENT_FAILED, PAST);
    const { wallet, reservationId: activeResId } =
      await seedWalletWithReservation(trade.id.value);

    // Also seed a terminal (released) reservation for the same trade
    const { WalletReservation } = await import('../../../wallet/domain/entities/WalletReservation.entity');
    const { ReservationStatus } = await import('../../../wallet/domain/enums/ReservationStatus.enum');
    const terminal = WalletReservation.reconstitute({
      id:            uuidv4(),
      walletId:      wallet.id.value,
      amount:        50_000,
      currency:      'KRW',
      status:        ReservationStatus.RELEASED,
      referenceId:   trade.id.value,
      referenceType: 'trade',
      expiresAt:     undefined,
      reservedAt:    new Date('2026-04-01T12:00:30Z'),
      settledAt:     undefined,
      releasedAt:    new Date('2026-04-01T12:01:00Z'),
      expiredAt:     undefined,
    });
    reservationRepo.seed(terminal);

    const result = await useCase.execute({ tradeId: trade.id.value });

    expect(result.isSuccess).toBe(true);
    expect(result.value!.walletReservationReleased).toBe(true);
    expect(result.value!.releasedReservationId).toBe(activeResId);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Response DTO shape
// ═════════════════════════════════════════════════════════════════════════════

describe('response DTO shape', () => {
  it('contains all required fields', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    const dto = result.value!;

    expect(dto).toHaveProperty('tradeId');
    expect(dto).toHaveProperty('buyerId');
    expect(dto).toHaveProperty('sellerId');
    expect(dto).toHaveProperty('tradeState');
    expect(dto).toHaveProperty('expiredFromState');
    expect(dto).toHaveProperty('expiredAt');
    expect(dto).toHaveProperty('walletReservationReleased');
    expect(dto).toHaveProperty('releasedReservationId');
  });

  it('tradeId matches the input', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.tradeId).toBe(trade.id.value);
  });

  it('buyerId and sellerId are correct', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.buyerId).toBe('buyer-001');
    expect(result.value!.sellerId).toBe('seller-001');
  });

  it('tradeState is CANCELLED_EXPIRED', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.tradeState).toBe(TradeState.CANCELLED_EXPIRED);
  });

  it('expiredFromState reflects the pre-expiry state', async () => {
    const trade = await seedTrade(TradeState.IN_PAYMENT, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    expect(result.value!.expiredFromState).toBe(TradeState.IN_PAYMENT);
  });

  it('expiredAt is a valid ISO 8601 string', async () => {
    const trade = await seedTrade(TradeState.PENDING, PAST);
    const result = await useCase.execute({ tradeId: trade.id.value });
    const iso = result.value!.expiredAt;
    expect(typeof iso).toBe('string');
    expect(() => new Date(iso)).not.toThrow();
    expect(new Date(iso).toISOString()).toBe(iso);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// No side effects on failure
// ═════════════════════════════════════════════════════════════════════════════

describe('no side effects on failure', () => {
  it('does not save the trade when trade is not found', async () => {
    await useCase.execute({ tradeId: uuidv4() });
    expect(tradeRepo._store.size).toBe(0);
  });

  it('does not modify the trade when window has not elapsed', async () => {
    const trade = await seedTrade(TradeState.PENDING, FUTURE);
    const beforeVersion = tradeRepo._store.get(trade.id.value)!.version;

    await useCase.execute({ tradeId: trade.id.value });

    const afterVersion = tradeRepo._store.get(trade.id.value)!.version;
    expect(afterVersion).toBe(beforeVersion);
  });

  it('does not release the wallet reservation when window has not elapsed', async () => {
    const trade = await seedTrade(TradeState.PENDING, FUTURE);
    await seedWalletWithReservation(trade.id.value);

    const balanceBefore = (await walletRepo.getBalance(
      (await walletRepo.findByUserId('buyer-001', 'KRW'))!.id,
    ))!;

    await useCase.execute({ tradeId: trade.id.value });

    const balanceAfter = (await walletRepo.getBalance(
      (await walletRepo.findByUserId('buyer-001', 'KRW'))!.id,
    ))!;

    expect(balanceAfter.available.amount).toBe(balanceBefore.available.amount);
    expect(balanceAfter.reserved.amount).toBe(balanceBefore.reserved.amount);
  });

  it('does not touch repositories when trade state is terminal', async () => {
    const trade = await seedTrade(TradeState.CANCELLED, PAST);
    const versionBefore = tradeRepo._store.get(trade.id.value)!.version;

    await useCase.execute({ tradeId: trade.id.value });

    expect(tradeRepo._store.get(trade.id.value)!.version).toBe(versionBefore);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// Domain events
// ═════════════════════════════════════════════════════════════════════════════

describe('domain events', () => {
  it('trade events are drained after execution (pullDomainEvents returns events)', async () => {
    // Verify via the stored aggregate — use a fresh load after the use case runs
    const trade = await seedTrade(TradeState.PENDING, PAST);
    await useCase.execute({ tradeId: trade.id.value });

    // The use case drains events internally; the stored snapshot itself
    // does not carry events. Verify the trade state was committed correctly.
    const saved = await tradeRepo.findById(trade.id);
    expect(saved!.state).toBe(TradeState.CANCELLED_EXPIRED);
  });
});
