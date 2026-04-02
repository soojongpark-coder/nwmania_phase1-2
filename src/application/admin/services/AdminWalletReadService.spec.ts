/**
 * AdminWalletReadService — unit tests.
 *
 * ─── Test doubles ─────────────────────────────────────────────────────────────
 *
 *   IWalletRepository        → InMemoryWalletRepository
 *   IWalletLedgerRepository  → InMemoryWalletLedgerRepository
 *   ILogger                  → jest-mocked child logger
 *
 * ─── Coverage catalogue ───────────────────────────────────────────────────────
 *
 *   getWalletBalance
 *     - Happy path: field correctness, ACTIVE / FROZEN / CLOSED status,
 *       zero balance, non-zero balance, updatedAt as ISO string
 *     - Not found: NotFoundException, 404 status, tradeId in message
 *     - Logging: child bindings, debug on entry, info on success, warn on miss
 *
 *   getLedgerEntries
 *     - Happy path: correct fields, walletId in entries, ISO recordedAt string,
 *       newest-first ordering, entryCount == entries.length
 *     - Empty ledger: success with count 0
 *     - Isolation: entries from other wallets not returned
 *     - Not found: NotFoundException
 *     - Logging
 *
 *   getReservationsByReferenceId
 *     - Happy path: correct fields, ISO timestamps, all statuses
 *     - No matches: count 0, success (no NotFoundException)
 *     - Cross-wallet: reservations from multiple wallets returned
 *     - Ordering: most-recent first
 *     - Terminal timestamps: settledAt / releasedAt / expiredAt
 *     - expiresAt present and absent
 *     - Logging
 */

import { jest } from '@jest/globals';
import { AdminWalletReadService }             from './AdminWalletReadService';
import { InMemoryWalletRepository }           from '../../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryWalletLedgerRepository }     from '../../../domains/wallet/infrastructure/persistence/InMemoryWalletLedgerRepository';
import { ILogger }                            from '../../../infrastructure/logging/Logger';
import { WalletAccount }                      from '../../../domains/wallet/domain/entities/WalletAccount.entity';
import { WalletLedgerEntry }                  from '../../../domains/wallet/domain/entities/WalletLedgerEntry.entity';
import { WalletReservationSnapshot }          from '../../../domains/wallet/domain/entities/WalletReservation.entity';
import { WalletId }                           from '../../../domains/wallet/domain/value-objects/WalletId.vo';
import { Money }                              from '../../../domains/wallet/domain/value-objects/Money.vo';
import { WalletStatus }                       from '../../../domains/wallet/domain/enums/WalletStatus.enum';
import { LedgerEntryType }                    from '../../../domains/wallet/domain/enums/LedgerEntryType.enum';
import { ReservationStatus }                  from '../../../domains/wallet/domain/enums/ReservationStatus.enum';
import { NotFoundException }                  from '../../../shared/domain/exceptions/ApplicationException';

// ─── Constants ────────────────────────────────────────────────────────────────

const UNKNOWN_WALLET_ID = '00000000-0000-4000-8000-000000000099';
const CURRENCY          = 'KRW';
const CORR              = 'corr-test';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Open a fresh zero-balance KRW wallet for a user.
 * Does NOT save it — caller must call `walletRepo.save(wallet)` or `walletRepo.seed(wallet)`.
 */
function openWallet(userId = 'usr_test', currency = CURRENCY): WalletAccount {
  return WalletAccount.open({ userId, currency, correlationId: CORR });
}

/**
 * Build and directly append a WalletLedgerEntry to the given ledger repository.
 *
 * Bypasses the aggregate write path so tests can set up ledger state
 * independently from the wallet save flow.
 */
async function appendLedgerEntry(
  ledgerRepo: InMemoryWalletLedgerRepository,
  overrides: {
    walletId:              string;
    type?:                 LedgerEntryType;
    amount?:               number;
    currency?:             string;
    availableBalanceAfter?: number;
    reservedBalanceAfter?:  number;
    referenceId?:          string;
    referenceType?:        string;
    correlationId?:        string;
    recordedAt?:           Date;
  },
): Promise<WalletLedgerEntry> {
  const currency = overrides.currency ?? CURRENCY;
  const amt      = overrides.amount   ?? 10_000;

  const entry = WalletLedgerEntry.record({
    walletId:              overrides.walletId,
    type:                  overrides.type                 ?? LedgerEntryType.CREDIT,
    amount:                Money.of(amt, currency),
    availableBalanceAfter: Money.of(overrides.availableBalanceAfter ?? amt, currency),
    reservedBalanceAfter:  Money.of(overrides.reservedBalanceAfter  ?? 0,   currency),
    referenceId:           overrides.referenceId  ?? 'ref-001',
    referenceType:         overrides.referenceType ?? 'deposit',
    correlationId:         overrides.correlationId ?? CORR,
  });

  // WalletLedgerEntry.record() generates its own UUID and timestamps the entry
  // at `new Date()`. For ordering tests, we reconstitute with a custom recordedAt.
  if (overrides.recordedAt) {
    const snap = entry.toSnapshot();
    const custom = WalletLedgerEntry.reconstitute({ ...snap, recordedAt: overrides.recordedAt });
    await ledgerRepo.append(custom);
    return custom;
  }

  await ledgerRepo.append(entry);
  return entry;
}

/**
 * Build a minimal WalletReservationSnapshot for test seeding.
 */
function makeReservationSnap(overrides: {
  walletId:      string;
  referenceId:   string;
  referenceType?: string;
  status?:       ReservationStatus;
  amount?:       number;
  currency?:     string;
  expiresAt?:    Date;
  reservedAt?:   Date;
  settledAt?:    Date;
  releasedAt?:   Date;
  expiredAt?:    Date;
}): WalletReservationSnapshot {
  return {
    id:            `res-${Math.random().toString(36).slice(2, 10)}`,
    walletId:      overrides.walletId,
    amount:        overrides.amount        ?? 5_000,
    currency:      overrides.currency      ?? CURRENCY,
    status:        overrides.status        ?? ReservationStatus.ACTIVE,
    referenceId:   overrides.referenceId,
    referenceType: overrides.referenceType ?? 'trade',
    expiresAt:     overrides.expiresAt,
    reservedAt:    overrides.reservedAt    ?? new Date(),
    settledAt:     overrides.settledAt,
    releasedAt:    overrides.releasedAt,
    expiredAt:     overrides.expiredAt,
  };
}

/**
 * Create a jest-mocked ILogger whose `child()` always returns itself.
 */
function makeLogger(): jest.Mocked<ILogger> {
  const log: jest.Mocked<ILogger> = {
    trace: jest.fn(),
    debug: jest.fn(),
    info:  jest.fn(),
    warn:  jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: jest.fn(),
  };
  log.child.mockReturnValue(log);
  return log;
}

// ─── Module-level variables ───────────────────────────────────────────────────

let walletRepo: InMemoryWalletRepository;
let ledgerRepo: InMemoryWalletLedgerRepository;
let logger:     jest.Mocked<ILogger>;
let service:    AdminWalletReadService;

beforeEach(() => {
  walletRepo = new InMemoryWalletRepository();
  ledgerRepo = new InMemoryWalletLedgerRepository();
  logger     = makeLogger();
  service    = new AdminWalletReadService(walletRepo, ledgerRepo, logger);
});

// ═════════════════════════════════════════════════════════════════════════════
// getWalletBalance
// ═════════════════════════════════════════════════════════════════════════════

describe('getWalletBalance', () => {
  // ─── Happy path ─────────────────────────────────────────────────────────────

  describe('happy path', () => {
    it('returns a success result for an existing wallet', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct walletId', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.walletId).toBe(wallet.id.value);
    });

    it('returns the correct userId', async () => {
      const wallet = openWallet('usr_alice');
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.userId).toBe('usr_alice');
    });

    it('returns the correct currency', async () => {
      const wallet = openWallet('usr_test', 'KRW');
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.currency).toBe('KRW');
    });

    it('returns ACTIVE status for a freshly opened wallet', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.status).toBe(WalletStatus.ACTIVE);
    });

    it('returns zero balances for a freshly opened wallet', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.availableBalance).toBe(0);
      expect(result.value.reservedBalance).toBe(0);
      expect(result.value.totalBalance).toBe(0);
    });

    it('returns correct non-zero available balance after a credit', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const loaded = await walletRepo.findById(wallet.id);
      loaded!.credit(
        Money.of(50_000, CURRENCY),
        { referenceId: 'dep_1', referenceType: 'deposit' },
        CORR,
      );
      await walletRepo.save(loaded!);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.availableBalance).toBe(50_000);
      expect(result.value.reservedBalance).toBe(0);
      expect(result.value.totalBalance).toBe(50_000);
    });

    it('reflects reserved balance when a reservation exists', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const w1 = await walletRepo.findById(wallet.id);
      w1!.credit(
        Money.of(100_000, CURRENCY),
        { referenceId: 'dep_1', referenceType: 'deposit' },
        CORR,
      );
      await walletRepo.save(w1!);

      const w2 = await walletRepo.findById(wallet.id);
      w2!.reserve(
        'res-001',
        Money.of(30_000, CURRENCY),
        { referenceId: 'trd_1', referenceType: 'trade' },
        undefined,
        CORR,
      );
      await walletRepo.save(w2!);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.availableBalance).toBe(70_000);
      expect(result.value.reservedBalance).toBe(30_000);
      expect(result.value.totalBalance).toBe(100_000);
    });

    it('totalBalance always equals availableBalance + reservedBalance', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const w1 = await walletRepo.findById(wallet.id);
      w1!.credit(Money.of(80_000, CURRENCY), { referenceId: 'dep', referenceType: 'deposit' }, CORR);
      await walletRepo.save(w1!);

      const w2 = await walletRepo.findById(wallet.id);
      w2!.reserve('res-a', Money.of(20_000, CURRENCY), { referenceId: 'trd', referenceType: 'trade' }, undefined, CORR);
      await walletRepo.save(w2!);

      const result = await service.getWalletBalance(wallet.id.value);
      const dto    = result.value;

      expect(dto.totalBalance).toBe(dto.availableBalance + dto.reservedBalance);
    });

    it('returns FROZEN status after the wallet is frozen', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const loaded = await walletRepo.findById(wallet.id);
      loaded!.freeze('risk flag', CORR);
      await walletRepo.save(loaded!);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.status).toBe(WalletStatus.FROZEN);
    });

    it('returns CLOSED status after the wallet is closed', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const loaded = await walletRepo.findById(wallet.id);
      loaded!.close(CORR);
      await walletRepo.save(loaded!);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.status).toBe(WalletStatus.CLOSED);
    });

    it('returns updatedAt as a valid ISO 8601 string', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);

      expect(result.value.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(() => new Date(result.value.updatedAt)).not.toThrow();
    });

    it('does not expose internal fields (version, createdAt, reservations)', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getWalletBalance(wallet.id.value);
      const dto    = result.value as unknown as Record<string, unknown>;

      expect(dto['version']).toBeUndefined();
      expect(dto['createdAt']).toBeUndefined();
      expect(dto['reservations']).toBeUndefined();
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown wallet id', async () => {
      const result = await service.getWalletBalance(UNKNOWN_WALLET_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException for an unknown wallet id', async () => {
      const result = await service.getWalletBalance(UNKNOWN_WALLET_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await service.getWalletBalance(UNKNOWN_WALLET_ID);

      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the walletId in the error message', async () => {
      const result = await service.getWalletBalance(UNKNOWN_WALLET_ID);

      expect(result.error.message).toContain(UNKNOWN_WALLET_ID);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with service, method, and walletId context', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getWalletBalance(wallet.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({
          service:  'AdminWalletReadService',
          method:   'getWalletBalance',
          walletId: wallet.id.value,
        }),
      );
    });

    it('logs debug on entry', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getWalletBalance(wallet.id.value);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getWalletBalance(wallet.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when wallet is not found', async () => {
      await service.getWalletBalance(UNKNOWN_WALLET_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getLedgerEntries
// ═════════════════════════════════════════════════════════════════════════════

describe('getLedgerEntries', () => {
  // ─── Happy path — entries present ───────────────────────────────────────────

  describe('happy path — with ledger entries', () => {
    it('returns a success result', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns the correct walletId in the DTO', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.walletId).toBe(wallet.id.value);
    });

    it('returns correct entryCount', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.entryCount).toBe(2);
      expect(result.value.entries).toHaveLength(2);
    });

    it('entryCount always equals entries.length', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.entryCount).toBe(result.value.entries.length);
    });

    it('maps entry fields correctly', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      const entry = await appendLedgerEntry(ledgerRepo, {
        walletId:              wallet.id.value,
        type:                  LedgerEntryType.CREDIT,
        amount:                50_000,
        availableBalanceAfter: 50_000,
        reservedBalanceAfter:  0,
        referenceId:           'dep_abc',
        referenceType:         'deposit',
        correlationId:         'corr-xyz',
      });

      const result = await service.getLedgerEntries(wallet.id.value);
      const dto    = result.value.entries[0];

      expect(dto.entryId).toBe(entry.id);
      expect(dto.walletId).toBe(wallet.id.value);
      expect(dto.type).toBe(LedgerEntryType.CREDIT);
      expect(dto.amount).toBe(50_000);
      expect(dto.currency).toBe(CURRENCY);
      expect(dto.availableBalanceAfter).toBe(50_000);
      expect(dto.reservedBalanceAfter).toBe(0);
      expect(dto.referenceId).toBe('dep_abc');
      expect(dto.referenceType).toBe('deposit');
      expect(dto.correlationId).toBe('corr-xyz');
    });

    it('returns recordedAt as a valid ISO 8601 string', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, { walletId: wallet.id.value });

      const result = await service.getLedgerEntries(wallet.id.value);

      const recordedAt = result.value.entries[0].recordedAt;
      expect(recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
      expect(() => new Date(recordedAt)).not.toThrow();
    });

    it('returns entries in newest-first order', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const t0 = Date.now();
      const e1 = await appendLedgerEntry(ledgerRepo, {
        walletId:   wallet.id.value,
        recordedAt: new Date(t0),
      });
      const e2 = await appendLedgerEntry(ledgerRepo, {
        walletId:   wallet.id.value,
        recordedAt: new Date(t0 + 1000),
      });
      const e3 = await appendLedgerEntry(ledgerRepo, {
        walletId:   wallet.id.value,
        recordedAt: new Date(t0 + 2000),
      });

      const result = await service.getLedgerEntries(wallet.id.value);

      // Newest first → e3, e2, e1
      expect(result.value.entries[0].entryId).toBe(e3.id);
      expect(result.value.entries[1].entryId).toBe(e2.id);
      expect(result.value.entries[2].entryId).toBe(e1.id);
    });

    it('maps RESERVATION_CREATED entry type correctly', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, {
        walletId: wallet.id.value,
        type:     LedgerEntryType.RESERVATION_CREATED,
      });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.entries[0].type).toBe(LedgerEntryType.RESERVATION_CREATED);
    });

    it('maps RESERVATION_SETTLED entry type correctly', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);
      await appendLedgerEntry(ledgerRepo, {
        walletId: wallet.id.value,
        type:     LedgerEntryType.RESERVATION_SETTLED,
      });

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.entries[0].type).toBe(LedgerEntryType.RESERVATION_SETTLED);
    });

    it('only returns entries belonging to the requested wallet', async () => {
      const walletA = openWallet('usr_A');
      const walletB = openWallet('usr_B');
      await walletRepo.save(walletA);
      await walletRepo.save(walletB);

      await appendLedgerEntry(ledgerRepo, { walletId: walletA.id.value });
      await appendLedgerEntry(ledgerRepo, { walletId: walletB.id.value });
      await appendLedgerEntry(ledgerRepo, { walletId: walletA.id.value });

      const result = await service.getLedgerEntries(walletA.id.value);

      expect(result.value.entryCount).toBe(2);
      expect(
        result.value.entries.every((e) => e.walletId === walletA.id.value),
      ).toBe(true);
    });
  });

  // ─── Happy path — empty ledger ───────────────────────────────────────────────

  describe('happy path — empty ledger', () => {
    it('returns a success result when no ledger entries exist', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.isSuccess).toBe(true);
    });

    it('returns entryCount 0 and an empty entries array', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      const result = await service.getLedgerEntries(wallet.id.value);

      expect(result.value.entryCount).toBe(0);
      expect(result.value.entries).toHaveLength(0);
    });
  });

  // ─── Not found ──────────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns a failure result for an unknown wallet id', async () => {
      const result = await service.getLedgerEntries(UNKNOWN_WALLET_ID);

      expect(result.isFailure).toBe(true);
    });

    it('returns NotFoundException', async () => {
      const result = await service.getLedgerEntries(UNKNOWN_WALLET_ID);

      expect(result.error).toBeInstanceOf(NotFoundException);
    });

    it('returns httpStatus 404', async () => {
      const result = await service.getLedgerEntries(UNKNOWN_WALLET_ID);

      expect((result.error as NotFoundException).httpStatus).toBe(404);
    });

    it('includes the walletId in the error message', async () => {
      const result = await service.getLedgerEntries(UNKNOWN_WALLET_ID);

      expect(result.error.message).toContain(UNKNOWN_WALLET_ID);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with the correct method binding', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getLedgerEntries(wallet.id.value);

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({
          service:  'AdminWalletReadService',
          method:   'getLedgerEntries',
          walletId: wallet.id.value,
        }),
      );
    });

    it('logs debug on entry', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getLedgerEntries(wallet.id.value);

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success', async () => {
      const wallet = openWallet();
      await walletRepo.save(wallet);

      await service.getLedgerEntries(wallet.id.value);

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs warn when wallet is not found', async () => {
      await service.getLedgerEntries(UNKNOWN_WALLET_ID);

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.info).not.toHaveBeenCalled();
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// getReservationsByReferenceId
// ═════════════════════════════════════════════════════════════════════════════

describe('getReservationsByReferenceId', () => {
  // ─── Helpers — seed reservations directly into wallet snapshots ─────────────

  /**
   * Seed a wallet with an embedded reservation snapshot.
   * Uses WalletAccount.reconstitute to inject reservation state without
   * going through the aggregate's reserve() method.
   */
  async function seedWalletWithReservation(
    snap: WalletReservationSnapshot,
  ): Promise<WalletAccount> {
    const wallet = openWallet('usr_seed');
    // Reconstitute with reservation embedded in the snapshot
    const walletSnap = wallet.toSnapshot();
    const withReservation = WalletAccount.reconstitute({
      ...walletSnap,
      reservations: [...walletSnap.reservations, snap],
    });
    await walletRepo.save(withReservation);
    return withReservation;
  }

  // ─── Happy path — matches found ─────────────────────────────────────────────

  describe('when matching reservations exist', () => {
    it('returns a success result', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'trd_abc',
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('trd_abc');

      expect(result.isSuccess).toBe(true);
    });

    it('returns the queried referenceId in the DTO', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'trd_xyz',
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('trd_xyz');

      expect(result.value.referenceId).toBe('trd_xyz');
    });

    it('returns the correct count', async () => {
      const walletA = openWallet('usr_A');
      const walletB = openWallet('usr_B');
      const snapA   = makeReservationSnap({ walletId: walletA.id.value, referenceId: 'trd_shared' });
      const snapB   = makeReservationSnap({ walletId: walletB.id.value, referenceId: 'trd_shared' });

      await seedWalletWithReservation(snapA);
      // Second wallet needs separate seeding
      const w2 = WalletAccount.reconstitute({
        ...walletB.toSnapshot(),
        reservations: [snapB],
      });
      await walletRepo.save(w2);

      const result = await service.getReservationsByReferenceId('trd_shared');

      expect(result.value.count).toBe(2);
      expect(result.value.reservations).toHaveLength(2);
    });

    it('count always equals reservations.length', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({ walletId: wallet.id.value, referenceId: 'ref_count' });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_count');

      expect(result.value.count).toBe(result.value.reservations.length);
    });

    it('maps reservation fields correctly', async () => {
      const wallet    = openWallet();
      const reservedAt = new Date('2025-05-01T10:00:00.000Z');
      const snap      = makeReservationSnap({
        walletId:      wallet.id.value,
        referenceId:   'trd_fields',
        referenceType: 'trade',
        amount:        25_000,
        currency:      CURRENCY,
        status:        ReservationStatus.ACTIVE,
        reservedAt,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('trd_fields');
      const dto    = result.value.reservations[0];

      expect(dto.reservationId).toBe(snap.id);
      expect(dto.walletId).toBe(wallet.id.value);
      expect(dto.status).toBe(ReservationStatus.ACTIVE);
      expect(dto.amount).toBe(25_000);
      expect(dto.currency).toBe(CURRENCY);
      expect(dto.referenceId).toBe('trd_fields');
      expect(dto.referenceType).toBe('trade');
      expect(dto.reservedAt).toBe(reservedAt.toISOString());
    });

    it('returns reservedAt as a valid ISO 8601 string', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({ walletId: wallet.id.value, referenceId: 'ref_iso' });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_iso');

      expect(result.value.reservations[0].reservedAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/,
      );
    });

    it('returns expiresAt as ISO string when configured', async () => {
      const expiry = new Date('2030-01-01T00:00:00.000Z');
      const wallet = openWallet();
      const snap   = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_expiry',
        expiresAt:   expiry,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_expiry');

      expect(result.value.reservations[0].expiresAt).toBe(expiry.toISOString());
    });

    it('returns expiresAt as null when not configured', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_no_expiry',
        // expiresAt not set
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_no_expiry');

      expect(result.value.reservations[0].expiresAt).toBeNull();
    });

    it('returns settledAt as ISO string for SETTLED reservation', async () => {
      const settledAt = new Date('2025-06-15T08:00:00.000Z');
      const wallet    = openWallet();
      const snap      = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_settled',
        status:      ReservationStatus.SETTLED,
        settledAt,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_settled');

      expect(result.value.reservations[0].status).toBe(ReservationStatus.SETTLED);
      expect(result.value.reservations[0].settledAt).toBe(settledAt.toISOString());
      expect(result.value.reservations[0].releasedAt).toBeNull();
      expect(result.value.reservations[0].expiredAt).toBeNull();
    });

    it('returns releasedAt as ISO string for RELEASED reservation', async () => {
      const releasedAt = new Date('2025-06-20T09:30:00.000Z');
      const wallet     = openWallet();
      const snap       = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_released',
        status:      ReservationStatus.RELEASED,
        releasedAt,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_released');

      expect(result.value.reservations[0].status).toBe(ReservationStatus.RELEASED);
      expect(result.value.reservations[0].releasedAt).toBe(releasedAt.toISOString());
      expect(result.value.reservations[0].settledAt).toBeNull();
      expect(result.value.reservations[0].expiredAt).toBeNull();
    });

    it('returns expiredAt as ISO string for EXPIRED reservation', async () => {
      const expiredAt = new Date('2025-05-30T00:01:00.000Z');
      const wallet    = openWallet();
      const snap      = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_expired',
        status:      ReservationStatus.EXPIRED,
        expiredAt,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_expired');

      expect(result.value.reservations[0].status).toBe(ReservationStatus.EXPIRED);
      expect(result.value.reservations[0].expiredAt).toBe(expiredAt.toISOString());
      expect(result.value.reservations[0].settledAt).toBeNull();
      expect(result.value.reservations[0].releasedAt).toBeNull();
    });

    it('returns null for all terminal timestamps on an ACTIVE reservation', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({
        walletId:    wallet.id.value,
        referenceId: 'ref_active',
        status:      ReservationStatus.ACTIVE,
      });
      await seedWalletWithReservation(snap);

      const result = await service.getReservationsByReferenceId('ref_active');
      const dto    = result.value.reservations[0];

      expect(dto.settledAt).toBeNull();
      expect(dto.releasedAt).toBeNull();
      expect(dto.expiredAt).toBeNull();
    });

    it('does not return reservations for a different referenceId', async () => {
      const wallet = openWallet();
      const snapA  = makeReservationSnap({ walletId: wallet.id.value, referenceId: 'trd_A' });
      const snapB  = makeReservationSnap({ walletId: wallet.id.value, referenceId: 'trd_B' });
      const w      = WalletAccount.reconstitute({
        ...wallet.toSnapshot(),
        reservations: [snapA, snapB],
      });
      await walletRepo.save(w);

      const result = await service.getReservationsByReferenceId('trd_A');

      expect(result.value.count).toBe(1);
      expect(result.value.reservations[0].referenceId).toBe('trd_A');
    });
  });

  // ─── No matches ─────────────────────────────────────────────────────────────

  describe('when no matching reservations exist', () => {
    it('returns a success result (not a failure)', async () => {
      const result = await service.getReservationsByReferenceId('trd_ghost');

      expect(result.isSuccess).toBe(true);
    });

    it('returns count 0 and an empty reservations array', async () => {
      const result = await service.getReservationsByReferenceId('trd_ghost');

      expect(result.value.count).toBe(0);
      expect(result.value.reservations).toHaveLength(0);
    });

    it('returns the queried referenceId even when no matches found', async () => {
      const result = await service.getReservationsByReferenceId('trd_ghost');

      expect(result.value.referenceId).toBe('trd_ghost');
    });

    it('never returns NotFoundException', async () => {
      const result = await service.getReservationsByReferenceId('trd_nobody');

      expect(result.isSuccess).toBe(true);
      expect(result.isFailure).toBe(false);
    });
  });

  // ─── Logging ────────────────────────────────────────────────────────────────

  describe('logging', () => {
    it('creates a child logger with referenceId context (not walletId)', async () => {
      await service.getReservationsByReferenceId('trd_log_test');

      expect(logger.child).toHaveBeenCalledWith(
        expect.objectContaining({
          service:     'AdminWalletReadService',
          method:      'getReservationsByReferenceId',
          referenceId: 'trd_log_test',
        }),
      );
    });

    it('child logger binding does NOT include walletId', async () => {
      await service.getReservationsByReferenceId('trd_log_test');

      const binding = (logger.child as jest.Mock).mock.calls[0][0] as Record<string, unknown>;
      expect(binding['walletId']).toBeUndefined();
    });

    it('logs debug on entry', async () => {
      await service.getReservationsByReferenceId('trd_debug');

      expect(logger.debug).toHaveBeenCalledTimes(1);
    });

    it('logs info on success (with matches)', async () => {
      const wallet = openWallet();
      const snap   = makeReservationSnap({ walletId: wallet.id.value, referenceId: 'trd_log_ok' });
      await seedWalletWithReservation(snap);

      await service.getReservationsByReferenceId('trd_log_ok');

      expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it('logs info on success (no matches — empty result is not a failure)', async () => {
      await service.getReservationsByReferenceId('trd_empty_log');

      expect(logger.info).toHaveBeenCalledTimes(1);
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

});
