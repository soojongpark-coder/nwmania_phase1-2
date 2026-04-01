import { TradeTimeoutJobRunner, TimeoutRule } from './TradeTimeoutJobRunner';
import { PaymentTimeoutPolicy }      from './PaymentTimeoutPolicy';
import { SellerResponseTimeoutPolicy } from './SellerResponseTimeoutPolicy';
import { InMemoryTradeRepository }   from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { Trade }                     from '../../domains/trade/domain/entities/Trade.entity';
import { TradeType }                 from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                from '../../domains/trade/domain/enums/TradeState.enum';

// ─── Helpers ────────────────────────────────────────────────────────────────

const FIVE_MINUTES = 5 * 60 * 1_000;
const ONE_HOUR     = 60 * 60 * 1_000;

function makeTrade(advanceTo: TradeState): Trade {
  const trade = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: 'seed',
  });

  if (advanceTo === TradeState.PENDING) return trade;
  trade.initiatePayment('seed');
  if (advanceTo === TradeState.IN_PAYMENT) return trade;
  trade.markPaymentFailed('seed');
  if (advanceTo === TradeState.PAYMENT_FAILED) return trade;
  trade.retryPayment('seed');
  trade.enterEscrow('seed');
  if (advanceTo === TradeState.IN_ESCROW) return trade;
  trade.requestSellerConfirmation('seed');
  if (advanceTo === TradeState.WAITING_SELLER) return trade;

  throw new Error(`Unsupported: ${advanceTo}`);
}

async function seedExpiredTrade(
  repo: InMemoryTradeRepository,
  state: TradeState,
  ageMs: number,
): Promise<Trade> {
  const trade = makeTrade(state);
  trade.pullDomainEvents();

  // Force old timestamps by manipulating the snapshot.
  const snap = trade.toSnapshot();
  const oldDate = new Date(Date.now() - ageMs);
  const oldSnap = { ...snap, createdAt: oldDate, updatedAt: oldDate };
  const restored = Trade.reconstitute(oldSnap);
  await repo.save(restored);
  return restored;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('TradeTimeoutJobRunner', () => {
  let repo: InMemoryTradeRepository;

  beforeEach(() => {
    repo = new InMemoryTradeRepository();
  });

  // ─── Payment timeout ────────────────────────────────────────────────────

  describe('payment timeout rule', () => {
    function makePaymentRule(): TimeoutRule {
      return {
        policy:     new PaymentTimeoutPolicy(FIVE_MINUTES),
        scanStates: [TradeState.PENDING, TradeState.IN_PAYMENT, TradeState.PAYMENT_FAILED],
        action:     async (trade, corr) => {
          trade.expire(corr);
          await repo.save(trade);
          return true;
        },
      };
    }

    it('expires trades past the payment window', async () => {
      await seedExpiredTrade(repo, TradeState.PENDING, FIVE_MINUTES + 1000);

      const runner = new TradeTimeoutJobRunner(repo, [makePaymentRule()]);
      const result = await runner.run();

      expect(result.transitioned).toBe(1);
      expect(result.skipped).toBe(0);
      expect(result.failed).toBe(0);
    });

    it('skips trades within the payment window', async () => {
      // Seed a fresh trade (not expired).
      const trade = makeTrade(TradeState.PENDING);
      trade.pullDomainEvents();
      await repo.save(trade);

      const runner = new TradeTimeoutJobRunner(repo, [makePaymentRule()]);
      const result = await runner.run();

      expect(result.transitioned).toBe(0);
      expect(result.skipped).toBe(1);
    });

    it('persists the trade as CANCELLED_EXPIRED', async () => {
      const trade = await seedExpiredTrade(repo, TradeState.IN_PAYMENT, FIVE_MINUTES + 1000);

      const runner = new TradeTimeoutJobRunner(repo, [makePaymentRule()]);
      await runner.run();

      const reloaded = await repo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.CANCELLED_EXPIRED);
    });

    it('handles multiple expired trades in one run', async () => {
      await seedExpiredTrade(repo, TradeState.PENDING, FIVE_MINUTES + 1000);
      await seedExpiredTrade(repo, TradeState.IN_PAYMENT, FIVE_MINUTES + 2000);
      await seedExpiredTrade(repo, TradeState.PAYMENT_FAILED, FIVE_MINUTES + 3000);

      const runner = new TradeTimeoutJobRunner(repo, [makePaymentRule()]);
      const result = await runner.run();

      expect(result.transitioned).toBe(3);
      expect(result.scanned).toBe(3);
    });
  });

  // ─── Seller response timeout ──────────────────────────────────────────

  describe('seller response timeout rule', () => {
    function makeSellerRule(): TimeoutRule {
      return {
        policy:     new SellerResponseTimeoutPolicy(ONE_HOUR),
        scanStates: [TradeState.WAITING_SELLER],
        action:     async (trade, corr) => {
          trade.cancel('Seller did not respond within the allowed timeframe', corr);
          await repo.save(trade);
          return true;
        },
      };
    }

    it('cancels WAITING_SELLER trades past the response window', async () => {
      await seedExpiredTrade(repo, TradeState.WAITING_SELLER, ONE_HOUR + 1000);

      const runner = new TradeTimeoutJobRunner(repo, [makeSellerRule()]);
      const result = await runner.run();

      expect(result.transitioned).toBe(1);
    });

    it('persists the trade as CANCELLED', async () => {
      const trade = await seedExpiredTrade(repo, TradeState.WAITING_SELLER, ONE_HOUR + 1000);

      const runner = new TradeTimeoutJobRunner(repo, [makeSellerRule()]);
      await runner.run();

      const reloaded = await repo.findById(trade.id);
      expect(reloaded!.state).toBe(TradeState.CANCELLED);
    });

    it('skips WAITING_SELLER trades within the window', async () => {
      const trade = makeTrade(TradeState.WAITING_SELLER);
      trade.pullDomainEvents();
      await repo.save(trade);

      const runner = new TradeTimeoutJobRunner(repo, [makeSellerRule()]);
      const result = await runner.run();

      expect(result.transitioned).toBe(0);
      expect(result.skipped).toBe(1);
    });
  });

  // ─── Multiple rules ───────────────────────────────────────────────────

  describe('multiple rules in one runner', () => {
    it('processes all rules in a single run', async () => {
      await seedExpiredTrade(repo, TradeState.PENDING, FIVE_MINUTES + 1000);
      await seedExpiredTrade(repo, TradeState.WAITING_SELLER, ONE_HOUR + 1000);

      const runner = new TradeTimeoutJobRunner(repo, [
        {
          policy:     new PaymentTimeoutPolicy(FIVE_MINUTES),
          scanStates: [TradeState.PENDING, TradeState.IN_PAYMENT, TradeState.PAYMENT_FAILED],
          action:     async (trade, corr) => { trade.expire(corr); await repo.save(trade); return true; },
        },
        {
          policy:     new SellerResponseTimeoutPolicy(ONE_HOUR),
          scanStates: [TradeState.WAITING_SELLER],
          action:     async (trade, corr) => { trade.cancel('Timeout', corr); await repo.save(trade); return true; },
        },
      ]);

      const result = await runner.run();
      expect(result.transitioned).toBe(2);
    });
  });

  // ─── Error handling ───────────────────────────────────────────────────

  describe('error handling', () => {
    it('continues processing after a single trade fails', async () => {
      await seedExpiredTrade(repo, TradeState.PENDING, FIVE_MINUTES + 1000);
      await seedExpiredTrade(repo, TradeState.PENDING, FIVE_MINUTES + 2000);

      let callCount = 0;
      const runner = new TradeTimeoutJobRunner(repo, [
        {
          policy:     new PaymentTimeoutPolicy(FIVE_MINUTES),
          scanStates: [TradeState.PENDING],
          action:     async (trade, corr) => {
            callCount++;
            if (callCount === 1) throw new Error('Simulated failure');
            trade.expire(corr);
            await repo.save(trade);
            return true;
          },
        },
      ]);

      const result = await runner.run();
      expect(result.transitioned).toBe(1);
      expect(result.failed).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].message).toContain('Simulated failure');
    });
  });

  // ─── Empty store ──────────────────────────────────────────────────────

  describe('empty store', () => {
    it('returns zeroed result when no trades exist', async () => {
      const runner = new TradeTimeoutJobRunner(repo, [
        {
          policy:     new PaymentTimeoutPolicy(FIVE_MINUTES),
          scanStates: [TradeState.PENDING],
          action:     async () => true,
        },
      ]);

      const result = await runner.run();
      expect(result.scanned).toBe(0);
      expect(result.transitioned).toBe(0);
      expect(result.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  // ─── Result shape ─────────────────────────────────────────────────────

  describe('result shape', () => {
    it('includes all required fields', async () => {
      const runner = new TradeTimeoutJobRunner(repo, []);
      const result = await runner.run();

      expect(result.jobName).toBe('trade_timeout');
      expect(typeof result.scanned).toBe('number');
      expect(typeof result.transitioned).toBe('number');
      expect(typeof result.skipped).toBe('number');
      expect(typeof result.failed).toBe('number');
      expect(Array.isArray(result.errors)).toBe(true);
      expect(typeof result.durationMs).toBe('number');
    });
  });
});
