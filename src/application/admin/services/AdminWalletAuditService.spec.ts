import { AdminWalletAuditService }          from './AdminWalletAuditService';
import { InMemoryWalletRepository }         from '../../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryWalletLedgerRepository }   from '../../../domains/wallet/infrastructure/persistence/InMemoryWalletLedgerRepository';
import { InMemoryWalletReservationRepository } from '../../../domains/wallet/infrastructure/persistence/InMemoryWalletReservationRepository';
import { WalletAccount }                    from '../../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money }                            from '../../../domains/wallet/domain/value-objects/Money.vo';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CID = 'audit-test';
const KRW = (n: number) => Money.of(n, 'KRW');

function openWallet(userId = 'usr_1'): WalletAccount {
  const w = WalletAccount.open({ userId, currency: 'KRW', correlationId: CID });
  w.pullDomainEvents();
  return w;
}

async function seedFundedWallet(
  walletRepo: InMemoryWalletRepository,
  ledgerRepo: InMemoryWalletLedgerRepository,
  amount = 50_000,
): Promise<WalletAccount> {
  const wallet = openWallet();
  wallet.credit(KRW(amount), { referenceId: 'dep_1', referenceType: 'deposit' }, CID);

  // Flush ledger entries.
  const entries = wallet.pullNewLedgerEntries();
  for (const entry of entries) {
    await ledgerRepo.append(entry);
  }

  wallet.pullDomainEvents();
  await walletRepo.save(wallet);
  return wallet;
}

async function seedWithReservation(
  walletRepo: InMemoryWalletRepository,
  ledgerRepo: InMemoryWalletLedgerRepository,
  amount = 50_000,
  reserveAmount = 10_000,
): Promise<WalletAccount> {
  const wallet = await seedFundedWallet(walletRepo, ledgerRepo, amount);

  // Reload to get version.
  const loaded = (await walletRepo.findById(wallet.id))!;
  const { v4: uuidv4 } = await import('uuid');
  const resId    = uuidv4();
  const expiresAt = new Date(Date.now() + 30 * 60 * 1_000);
  loaded.reserve(resId, KRW(reserveAmount), { referenceId: 'trd_1', referenceType: 'trade' }, expiresAt, CID);

  const entries = loaded.pullNewLedgerEntries();
  for (const entry of entries) {
    await ledgerRepo.append(entry);
  }

  loaded.pullDomainEvents();
  await walletRepo.save(loaded);
  return loaded;
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let walletRepo:      InMemoryWalletRepository;
let ledgerRepo:      InMemoryWalletLedgerRepository;
let reservationRepo: InMemoryWalletReservationRepository;
let service:         AdminWalletAuditService;

beforeEach(() => {
  walletRepo      = new InMemoryWalletRepository();
  ledgerRepo      = new InMemoryWalletLedgerRepository();
  reservationRepo = new InMemoryWalletReservationRepository();
  service         = new AdminWalletAuditService(walletRepo, ledgerRepo, reservationRepo);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AdminWalletAuditService', () => {
  // ─── inspectBalance ───────────────────────────────────────────────────

  describe('inspectBalance()', () => {
    it('returns current balance for a funded wallet', async () => {
      const wallet = await seedFundedWallet(walletRepo, ledgerRepo, 50_000);

      const result = await service.inspectBalance(wallet.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.availableBalance).toBe(50_000);
      expect(result.value.reservedBalance).toBe(0);
      expect(result.value.totalBalance).toBe(50_000);
      expect(result.value.currency).toBe('KRW');
    });

    it('shows reserved balance after a reservation', async () => {
      const wallet = await seedWithReservation(walletRepo, ledgerRepo, 50_000, 10_000);

      const result = await service.inspectBalance(wallet.id.value);

      expect(result.value.availableBalance).toBe(40_000);
      expect(result.value.reservedBalance).toBe(10_000);
      expect(result.value.totalBalance).toBe(50_000);
    });

    it('returns NOT_FOUND for missing wallet', async () => {
      const result = await service.inspectBalance('f47ac10b-58cc-4372-a567-0e02b2c3d479');
      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── inspectLedger ────────────────────────────────────────────────────

  describe('inspectLedger()', () => {
    it('returns ledger entries', async () => {
      const wallet = await seedFundedWallet(walletRepo, ledgerRepo, 50_000);

      const result = await service.inspectLedger(wallet.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.totalCount).toBeGreaterThanOrEqual(1);
      expect(result.value.entries[0].amount).toBe(50_000);
    });

    it('includes running balances', async () => {
      const wallet = await seedFundedWallet(walletRepo, ledgerRepo, 50_000);

      const result = await service.inspectLedger(wallet.id.value);
      const last   = result.value.entries[result.value.entries.length - 1];

      expect(last.availableBalanceAfter).toBe(50_000);
      expect(last.reservedBalanceAfter).toBe(0);
    });

    it('formats timestamps as ISO 8601', async () => {
      const wallet = await seedFundedWallet(walletRepo, ledgerRepo);

      const result = await service.inspectLedger(wallet.id.value);

      expect(result.value.entries[0].recordedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── inspectReservations ──────────────────────────────────────────────

  describe('inspectReservations()', () => {
    it('separates active and terminal reservations', async () => {
      const wallet = await seedWithReservation(walletRepo, ledgerRepo, 50_000, 10_000);

      const result = await service.inspectReservations(wallet.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.activeCount).toBe(1);
      expect(result.value.active[0].amount).toBe(10_000);
      expect(result.value.active[0].status).toBe('ACTIVE');
    });

    it('returns empty when no reservations', async () => {
      const wallet = await seedFundedWallet(walletRepo, ledgerRepo);

      const result = await service.inspectReservations(wallet.id.value);

      expect(result.value.activeCount).toBe(0);
      expect(result.value.totalCount).toBe(0);
    });
  });

  // ─── runFullAudit — healthy wallet ────────────────────────────────────

  describe('runFullAudit() — healthy wallet', () => {
    it('returns isHealthy = true for a consistent wallet', async () => {
      const wallet = await seedWithReservation(walletRepo, ledgerRepo, 50_000, 10_000);

      const result = await service.runFullAudit(wallet.id.value);

      expect(result.isSuccess).toBe(true);
      expect(result.value.isHealthy).toBe(true);
      expect(result.value.findings).toHaveLength(0);
    });

    it('includes all sections in the report', async () => {
      const wallet = await seedWithReservation(walletRepo, ledgerRepo, 50_000, 10_000);

      const result = await service.runFullAudit(wallet.id.value);
      const report = result.value;

      expect(report.wallet.walletId).toBe(wallet.id.value);
      expect(report.ledger.totalCount).toBeGreaterThanOrEqual(1);
      expect(report.reservations.activeCount).toBe(1);
      expect(report.auditedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── runFullAudit — balance without ledger ────────────────────────────

  describe('runFullAudit() — balance without ledger', () => {
    it('detects non-zero balance with no ledger entries', async () => {
      // Create wallet with balance but don't save ledger entries.
      const wallet = openWallet();
      wallet.credit(KRW(50_000), { referenceId: 'dep', referenceType: 'deposit' }, CID);
      wallet.pullNewLedgerEntries(); // discard
      wallet.pullDomainEvents();
      await walletRepo.save(wallet);

      const result = await service.runFullAudit(wallet.id.value);

      expect(result.value.isHealthy).toBe(false);
      const finding = result.value.findings.find((f) => f.code === 'BALANCE_WITHOUT_LEDGER');
      expect(finding).toBeDefined();
      expect(finding!.severity).toBe('WARNING');
    });
  });

  // ─── runFullAudit — empty wallet is healthy ───────────────────────────

  describe('runFullAudit() — empty wallet', () => {
    it('is healthy for a zero-balance wallet with no entries', async () => {
      const wallet = openWallet();
      wallet.pullDomainEvents();
      await walletRepo.save(wallet);

      const result = await service.runFullAudit(wallet.id.value);

      expect(result.value.isHealthy).toBe(true);
      expect(result.value.findings).toHaveLength(0);
    });
  });

  // ─── NOT_FOUND ────────────────────────────────────────────────────────

  describe('not found', () => {
    it('returns NOT_FOUND for all methods', async () => {
      const id = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

      expect((await service.inspectBalance(id)).isFailure).toBe(true);
      expect((await service.inspectLedger(id)).isFailure).toBe(true);
      expect((await service.inspectReservations(id)).isFailure).toBe(true);
      expect((await service.runFullAudit(id)).isFailure).toBe(true);
    });
  });
});
