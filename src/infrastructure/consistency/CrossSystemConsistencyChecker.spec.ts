import { CrossSystemConsistencyChecker }  from './CrossSystemConsistencyChecker';
import { StubLegacySystemConnector }      from './StubLegacySystemConnector';
import { InMemoryTradeRepository }        from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryWalletRepository }       from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { Trade }                          from '../../domains/trade/domain/entities/Trade.entity';
import { WalletAccount }                  from '../../domains/wallet/domain/entities/WalletAccount.entity';
import { Money }                          from '../../domains/wallet/domain/value-objects/Money.vo';
import { TradeType }                      from '../../domains/trade/domain/enums/TradeType.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR = 'seed';

async function seedTrade(repo: InMemoryTradeRepository, state: 'PENDING' | 'COMPLETED' = 'PENDING'): Promise<Trade> {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  if (state === 'COMPLETED') {
    trade.initiatePayment(CORR);
    trade.markPaymentFailed(CORR);
    trade.retryPayment(CORR);
    trade.enterEscrow(CORR);
    trade.confirmDelivery(CORR);
  }
  trade.pullDomainEvents();
  await repo.save(trade);
  return trade;
}

async function seedWallet(repo: InMemoryWalletRepository, userId = 'buyer', amount = 50_000): Promise<WalletAccount> {
  const w = WalletAccount.open({ userId, currency: 'KRW', correlationId: CORR });
  w.credit(Money.of(amount, 'KRW'), { referenceId: 'dep', referenceType: 'deposit' }, CORR);
  w.pullNewLedgerEntries();
  w.pullDomainEvents();
  await repo.save(w);
  return w;
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let paymentRepo: InMemoryPaymentRequestRepository;
let walletRepo:  InMemoryWalletRepository;
let legacy:      StubLegacySystemConnector;
let checker:     CrossSystemConsistencyChecker;

beforeEach(() => {
  tradeRepo   = new InMemoryTradeRepository();
  paymentRepo = new InMemoryPaymentRequestRepository();
  walletRepo  = new InMemoryWalletRepository();
  legacy      = new StubLegacySystemConnector();
  checker     = new CrossSystemConsistencyChecker(tradeRepo, paymentRepo, walletRepo, legacy);
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('CrossSystemConsistencyChecker', () => {
  // ─── Trade consistency ────────────────────────────────────────────────

  describe('checkTrade()', () => {
    it('reports MATCH when trade state matches', async () => {
      const trade = await seedTrade(tradeRepo, 'PENDING');
      legacy.trades.set(trade.id.value, {
        tradeId:      trade.id.value,
        status:       'PENDING',
        buyerUserId:  'buyer',
        sellerUserId: 'seller',
        amount:       0,
        currency:     'KRW',
        createdAt:    trade.createdAt.toISOString(),
        updatedAt:    trade.updatedAt.toISOString(),
      });

      const result = await checker.checkTrade(trade.id.value);

      expect(result.isConsistent).toBe(true);
      const statusFinding = result.findings.find((f) => f.field === 'status');
      expect(statusFinding?.severity).toBe('MATCH');
    });

    it('reports MISMATCH when trade status differs', async () => {
      const trade = await seedTrade(tradeRepo, 'COMPLETED');
      legacy.trades.set(trade.id.value, {
        tradeId:      trade.id.value,
        status:       'PENDING', // legacy still shows PENDING
        buyerUserId:  'buyer',
        sellerUserId: 'seller',
        amount:       0,
        currency:     'KRW',
        createdAt:    trade.createdAt.toISOString(),
        updatedAt:    trade.updatedAt.toISOString(),
      });

      const result = await checker.checkTrade(trade.id.value);

      expect(result.isConsistent).toBe(false);
      expect(result.summary.mismatches).toBeGreaterThanOrEqual(1);
    });

    it('reports MISSING when trade exists in new but not legacy', async () => {
      const trade = await seedTrade(tradeRepo);
      // No legacy record seeded.

      const result = await checker.checkTrade(trade.id.value);

      expect(result.isConsistent).toBe(false);
      const missing = result.findings.find((f) => f.severity === 'MISSING');
      expect(missing).toBeDefined();
      expect(missing!.description).toContain('not in legacy');
    });

    it('reports MISSING when trade exists in legacy but not new', async () => {
      const fakeId = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
      legacy.trades.set(fakeId, {
        tradeId: fakeId, status: 'COMPLETED',
        buyerUserId: 'b', sellerUserId: 's',
        amount: 0, currency: 'KRW',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      });

      const result = await checker.checkTrade(fakeId);

      expect(result.isConsistent).toBe(false);
      const missing = result.findings.find((f) => f.severity === 'MISSING');
      expect(missing!.description).toContain('not in new platform');
    });

    it('maps new-platform COMPLETED to legacy COMPLETED', async () => {
      const trade = await seedTrade(tradeRepo, 'COMPLETED');
      legacy.trades.set(trade.id.value, {
        tradeId: trade.id.value, status: 'COMPLETED',
        buyerUserId: 'buyer', sellerUserId: 'seller',
        amount: 0, currency: 'KRW',
        createdAt: trade.createdAt.toISOString(),
        updatedAt: trade.updatedAt.toISOString(),
      });

      const result = await checker.checkTrade(trade.id.value);
      expect(result.isConsistent).toBe(true);
    });
  });

  // ─── Wallet consistency ───────────────────────────────────────────────

  describe('checkWallet()', () => {
    it('reports MATCH when balances agree', async () => {
      const wallet = await seedWallet(walletRepo, 'buyer', 50_000);
      legacy.wallets.set('buyer', {
        walletId: wallet.id.value, userId: 'buyer',
        balance: 50_000, currency: 'KRW',
        updatedAt: new Date().toISOString(),
      });

      const result = await checker.checkWallet(wallet.id.value, 'buyer');

      expect(result.isConsistent).toBe(true);
    });

    it('reports MISMATCH when balances differ', async () => {
      const wallet = await seedWallet(walletRepo, 'buyer', 50_000);
      legacy.wallets.set('buyer', {
        walletId: wallet.id.value, userId: 'buyer',
        balance: 40_000, // mismatch
        currency: 'KRW',
        updatedAt: new Date().toISOString(),
      });

      const result = await checker.checkWallet(wallet.id.value, 'buyer');

      expect(result.isConsistent).toBe(false);
      expect(result.summary.mismatches).toBeGreaterThanOrEqual(1);
    });

    it('reports MISSING when wallet not in legacy', async () => {
      const wallet = await seedWallet(walletRepo, 'buyer');

      const result = await checker.checkWallet(wallet.id.value, 'buyer');

      expect(result.isConsistent).toBe(false);
      expect(result.findings.some((f) => f.severity === 'MISSING')).toBe(true);
    });
  });

  // ─── Batch check ──────────────────────────────────────────────────────

  describe('checkTrades()', () => {
    it('produces a report for multiple trades', async () => {
      const t1 = await seedTrade(tradeRepo);
      const t2 = await seedTrade(tradeRepo);

      // Only t1 has a legacy match.
      legacy.trades.set(t1.id.value, {
        tradeId: t1.id.value, status: 'PENDING',
        buyerUserId: 'buyer', sellerUserId: 'seller',
        amount: 0, currency: 'KRW',
        createdAt: t1.createdAt.toISOString(), updatedAt: t1.updatedAt.toISOString(),
      });

      const report = await checker.checkTrades([t1.id.value, t2.id.value]);

      expect(report.totalChecked).toBe(2);
      expect(report.inconsistentCount).toBe(1); // t2 missing in legacy
      expect(report.allConsistent).toBe(false);
    });

    it('reports allConsistent when all trades match', async () => {
      const t1 = await seedTrade(tradeRepo);
      legacy.trades.set(t1.id.value, {
        tradeId: t1.id.value, status: 'PENDING',
        buyerUserId: 'buyer', sellerUserId: 'seller',
        amount: 0, currency: 'KRW',
        createdAt: t1.createdAt.toISOString(), updatedAt: t1.updatedAt.toISOString(),
      });

      const report = await checker.checkTrades([t1.id.value]);

      expect(report.allConsistent).toBe(true);
    });

    it('includes ISO timestamp', async () => {
      const report = await checker.checkTrades([]);
      expect(report.reportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── Summary counts ───────────────────────────────────────────────────

  describe('summary', () => {
    it('counts findings by severity', async () => {
      const trade = await seedTrade(tradeRepo, 'COMPLETED');
      legacy.trades.set(trade.id.value, {
        tradeId: trade.id.value, status: 'PENDING', // MISMATCH
        buyerUserId: 'buyer', sellerUserId: 'seller',
        amount: 0, currency: 'KRW',
        createdAt: trade.createdAt.toISOString(),
        updatedAt: trade.updatedAt.toISOString(),
      });

      const result = await checker.checkTrade(trade.id.value);

      expect(result.summary.matches).toBeGreaterThanOrEqual(0);
      expect(result.summary.mismatches).toBeGreaterThanOrEqual(1);
      expect(typeof result.summary.errors).toBe('number');
    });
  });

  // ─── compareField helper ──────────────────────────────────────────────

  describe('compareField()', () => {
    // Importing directly for isolated testing.
    const { compareField } = require('./ConsistencyCheckResult');

    it('returns MATCH for identical values', () => {
      expect(compareField('test', 'f', 'A', 'A').severity).toBe('MATCH');
    });

    it('returns INFO for case-insensitive match', () => {
      expect(compareField('test', 'f', 'completed', 'COMPLETED').severity).toBe('INFO');
    });

    it('returns MISMATCH for different values', () => {
      expect(compareField('test', 'f', 'A', 'B').severity).toBe('MISMATCH');
    });
  });
});
