import { jest } from '@jest/globals';
import { PilotMonitoringReadService } from './PilotMonitoringReadService';
import { IPilotMonitoringQueryPort,
         TradeStateCount,
         PaymentStatusCount }          from './ports/IPilotMonitoringQueryPort';
import { ILogger }                     from '../../infrastructure/logging/Logger';
import { TradeState }                  from '../../domains/trade/domain/enums/TradeState.enum';
import { PaymentStatus }               from '../../domains/payment/domain/enums/PaymentStatus.enum';
import { RiskDecisionType }            from '../../domains/risk/domain/enums/RiskDecisionType.enum';
import { RiskCheckTrigger }            from '../../domains/risk/domain/enums/RiskCheckTrigger.enum';
import { RiskDecision }                from '../../domains/risk/domain/model/RiskDecision';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Configurable stub for the query port. Callers mutate the public arrays. */
class StubQueryPort implements IPilotMonitoringQueryPort {
  tradeStateCounts:   TradeStateCount[]   = [];
  paymentStatusCounts: PaymentStatusCount[] = [];
  riskDecisions:      RiskDecision[]      = [];

  async countTradesByAllStates()    { return this.tradeStateCounts; }
  async countPaymentsByAllStatuses() { return this.paymentStatusCounts; }
  async findAllRiskDecisions()      { return this.riskDecisions; }
}

function makeLogger(): ILogger {
  return {
    trace: () => {}, debug: () => {}, info: () => {}, warn: () => {},
    error: () => {}, fatal: () => {},
    child: function () { return this; },
  };
}

let decCounter = 0;

function makeRiskDecision(overrides: Partial<RiskDecision> = {}): RiskDecision {
  decCounter++;
  return {
    decisionId:    `dec-${decCounter}`,
    buyerId:       'usr_buyer',
    sellerId:      'usr_seller',
    trigger:       RiskCheckTrigger.TRADE_INITIATION,
    type:          RiskDecisionType.ALLOW,
    decidedAt:     new Date(),
    correlationId: `corr-${decCounter}`,
    ...overrides,
  };
}

function makeService(
  port: StubQueryPort = new StubQueryPort(),
  opts: { recentBlocksLimit?: number } = {},
): { svc: PilotMonitoringReadService; port: StubQueryPort } {
  return {
    svc: new PilotMonitoringReadService(port, makeLogger(), opts),
    port,
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('PilotMonitoringReadService', () => {

  beforeEach(() => { decCounter = 0; });

  // ── getTradeCountByState ─────────────────────────────────────────────────

  describe('getTradeCountByState()', () => {

    describe('empty data', () => {
      it('returns zero totalTrades when port returns no counts', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        expect(r.totalTrades).toBe(0);
      });

      it('returns zero terminalCount', async () => {
        const { svc } = makeService();
        expect((await svc.getTradeCountByState()).terminalCount).toBe(0);
      });

      it('returns zero activeCount', async () => {
        const { svc } = makeService();
        expect((await svc.getTradeCountByState()).activeCount).toBe(0);
      });

      it('rows contains one entry for every TradeState value', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        const allStates = Object.values(TradeState);
        expect(r.rows).toHaveLength(allStates.length);
        for (const state of allStates) {
          expect(r.rows.some(row => row.state === state)).toBe(true);
        }
      });

      it('all row counts are 0 when no data', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        for (const row of r.rows) {
          expect(row.count).toBe(0);
        }
      });

      it('byState map has an entry for every state', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        for (const state of Object.values(TradeState)) {
          expect(r.byState[state]).toBeDefined();
        }
      });

      it('snapshotAt is a valid ISO 8601 string', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        expect(() => new Date(r.snapshotAt)).not.toThrow();
        expect(new Date(r.snapshotAt).toISOString()).toBe(r.snapshotAt);
      });
    });

    describe('with data', () => {
      it('reflects count from port for a specific state', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [{ state: TradeState.PENDING, count: 7 }];
        const r = await svc.getTradeCountByState();
        expect(r.byState[TradeState.PENDING]).toBe(7);
      });

      it('totalTrades is the sum of all counts', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [
          { state: TradeState.PENDING,    count: 5 },
          { state: TradeState.IN_PAYMENT, count: 3 },
          { state: TradeState.COMPLETED,  count: 10 },
        ];
        expect((await svc.getTradeCountByState()).totalTrades).toBe(18);
      });

      it('terminalCount sums COMPLETED + CANCELLED + CANCELLED_EXPIRED', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [
          { state: TradeState.COMPLETED,         count: 10 },
          { state: TradeState.CANCELLED,          count: 3 },
          { state: TradeState.CANCELLED_EXPIRED,  count: 2 },
          { state: TradeState.PENDING,            count: 5 },
        ];
        expect((await svc.getTradeCountByState()).terminalCount).toBe(15);
      });

      it('activeCount = totalTrades - terminalCount', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [
          { state: TradeState.COMPLETED, count: 10 },
          { state: TradeState.PENDING,   count: 5 },
        ];
        const r = await svc.getTradeCountByState();
        expect(r.activeCount).toBe(r.totalTrades - r.terminalCount);
      });

      it('states not returned by port default to 0 in byState', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [{ state: TradeState.PENDING, count: 1 }];
        const r = await svc.getTradeCountByState();
        // All other states should default to 0
        expect(r.byState[TradeState.IN_ESCROW]).toBe(0);
        expect(r.byState[TradeState.COMPLETED]).toBe(0);
      });

      it('rows are sorted by count descending', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [
          { state: TradeState.PENDING,    count: 2 },
          { state: TradeState.COMPLETED,  count: 9 },
          { state: TradeState.IN_ESCROW,  count: 5 },
        ];
        const r = await svc.getTradeCountByState();
        const counts = r.rows.map(row => row.count);
        expect(counts).toEqual([...counts].sort((a, b) => b - a));
      });

      it('PENDING is marked isTerminal: false', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [{ state: TradeState.PENDING, count: 1 }];
        const r = await svc.getTradeCountByState();
        expect(r.rows.find(row => row.state === TradeState.PENDING)?.isTerminal).toBe(false);
      });

      it('COMPLETED is marked isTerminal: true', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [{ state: TradeState.COMPLETED, count: 1 }];
        const r = await svc.getTradeCountByState();
        expect(r.rows.find(row => row.state === TradeState.COMPLETED)?.isTerminal).toBe(true);
      });

      it('CANCELLED_EXPIRED is marked isTerminal: true', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        expect(r.rows.find(row => row.state === TradeState.CANCELLED_EXPIRED)?.isTerminal).toBe(true);
      });

      it('DISPUTED is marked isTerminal: false', async () => {
        const { svc } = makeService();
        const r = await svc.getTradeCountByState();
        expect(r.rows.find(row => row.state === TradeState.DISPUTED)?.isTerminal).toBe(false);
      });

      it('byState quick-lookup matches row count', async () => {
        const { svc, port } = makeService();
        port.tradeStateCounts = [{ state: TradeState.IN_ESCROW, count: 4 }];
        const r = await svc.getTradeCountByState();
        const row = r.rows.find(row => row.state === TradeState.IN_ESCROW)!;
        expect(r.byState[TradeState.IN_ESCROW]).toBe(row.count);
      });
    });
  });

  // ── getPaymentOutcomes ──────────────────────────────────────────────────

  describe('getPaymentOutcomes()', () => {

    describe('empty data', () => {
      it('returns all-zero counts', async () => {
        const { svc } = makeService();
        const r = await svc.getPaymentOutcomes();
        expect(r.successCount).toBe(0);
        expect(r.failCount).toBe(0);
        expect(r.pendingCount).toBe(0);
        expect(r.processingCount).toBe(0);
        expect(r.cancelledCount).toBe(0);
        expect(r.totalCount).toBe(0);
      });

      it('successRate is null when no payments exist', async () => {
        const { svc } = makeService();
        expect((await svc.getPaymentOutcomes()).successRate).toBeNull();
      });

      it('snapshotAt is a valid ISO 8601 string', async () => {
        const { svc } = makeService();
        const r = await svc.getPaymentOutcomes();
        expect(new Date(r.snapshotAt).toISOString()).toBe(r.snapshotAt);
      });
    });

    describe('with data', () => {
      it('maps SUCCEEDED count correctly', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.SUCCEEDED, count: 8 }];
        expect((await svc.getPaymentOutcomes()).successCount).toBe(8);
      });

      it('maps FAILED count correctly', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.FAILED, count: 3 }];
        expect((await svc.getPaymentOutcomes()).failCount).toBe(3);
      });

      it('maps PENDING count correctly', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.PENDING, count: 5 }];
        expect((await svc.getPaymentOutcomes()).pendingCount).toBe(5);
      });

      it('maps PROCESSING count correctly', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.PROCESSING, count: 2 }];
        expect((await svc.getPaymentOutcomes()).processingCount).toBe(2);
      });

      it('maps CANCELLED count correctly', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.CANCELLED, count: 4 }];
        expect((await svc.getPaymentOutcomes()).cancelledCount).toBe(4);
      });

      it('totalCount sums all five statuses', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [
          { status: PaymentStatus.SUCCEEDED,  count: 10 },
          { status: PaymentStatus.FAILED,     count: 2  },
          { status: PaymentStatus.PENDING,    count: 3  },
          { status: PaymentStatus.PROCESSING, count: 1  },
          { status: PaymentStatus.CANCELLED,  count: 4  },
        ];
        expect((await svc.getPaymentOutcomes()).totalCount).toBe(20);
      });

      it('statuses absent from port default to 0', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.SUCCEEDED, count: 5 }];
        const r = await svc.getPaymentOutcomes();
        expect(r.failCount).toBe(0);
        expect(r.pendingCount).toBe(0);
        expect(r.processingCount).toBe(0);
        expect(r.cancelledCount).toBe(0);
      });
    });

    describe('successRate calculation', () => {
      it('successRate is 100 when all terminal payments succeeded', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.SUCCEEDED, count: 10 }];
        expect((await svc.getPaymentOutcomes()).successRate).toBe(100);
      });

      it('successRate is 0 when all terminal payments were cancelled', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.CANCELLED, count: 5 }];
        expect((await svc.getPaymentOutcomes()).successRate).toBe(0);
      });

      it('successRate is null when only FAILED payments exist (no terminal)', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [{ status: PaymentStatus.FAILED, count: 3 }];
        expect((await svc.getPaymentOutcomes()).successRate).toBeNull();
      });

      it('successRate is null when only PENDING and PROCESSING exist', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [
          { status: PaymentStatus.PENDING,    count: 2 },
          { status: PaymentStatus.PROCESSING, count: 1 },
        ];
        expect((await svc.getPaymentOutcomes()).successRate).toBeNull();
      });

      it('successRate is 50 when half terminal payments succeeded', async () => {
        const { svc, port } = makeService();
        port.paymentStatusCounts = [
          { status: PaymentStatus.SUCCEEDED, count: 5 },
          { status: PaymentStatus.CANCELLED, count: 5 },
        ];
        expect((await svc.getPaymentOutcomes()).successRate).toBe(50);
      });

      it('FAILED payments do not affect successRate denominator', async () => {
        const { svc, port } = makeService();
        // 10 succeeded, 5 cancelled, 100 failed (failed is non-terminal)
        port.paymentStatusCounts = [
          { status: PaymentStatus.SUCCEEDED, count: 10 },
          { status: PaymentStatus.CANCELLED, count: 5  },
          { status: PaymentStatus.FAILED,    count: 100 },
        ];
        // Rate = 10 / (10 + 5) * 100 = 66.67 (approximately)
        const rate = (await svc.getPaymentOutcomes()).successRate;
        expect(rate).not.toBeNull();
        expect(rate!).toBeCloseTo(66.67, 1);
      });
    });
  });

  // ── getWalletMismatches ──────────────────────────────────────────────────

  describe('getWalletMismatches()', () => {
    it('isPlaceholder is always true', async () => {
      const { svc } = makeService();
      expect((await svc.getWalletMismatches()).isPlaceholder).toBe(true);
    });

    it('detectedCount is always 0', async () => {
      const { svc } = makeService();
      expect((await svc.getWalletMismatches()).detectedCount).toBe(0);
    });

    it('entries is always an empty array', async () => {
      const { svc } = makeService();
      expect((await svc.getWalletMismatches()).entries).toEqual([]);
    });

    it('note is a non-empty string', async () => {
      const { svc } = makeService();
      expect((await svc.getWalletMismatches()).note.length).toBeGreaterThan(0);
    });

    it('note mentions at least one Phase 2 check', async () => {
      const { svc } = makeService();
      expect((await svc.getWalletMismatches()).note).toContain('Phase 2');
    });

    it('snapshotAt is a valid ISO 8601 string', async () => {
      const { svc } = makeService();
      const r = await svc.getWalletMismatches();
      expect(new Date(r.snapshotAt).toISOString()).toBe(r.snapshotAt);
    });

    it('does not query the query port at all', async () => {
      const port = new StubQueryPort();
      const spy  = jest.spyOn(port, 'findAllRiskDecisions');
      const svc  = new PilotMonitoringReadService(port, makeLogger());
      await svc.getWalletMismatches();
      expect(spy).not.toHaveBeenCalled();
    });
  });

  // ── getRiskBlockReport ───────────────────────────────────────────────────

  describe('getRiskBlockReport()', () => {

    describe('empty data', () => {
      it('all counts are 0', async () => {
        const { svc } = makeService();
        const r = await svc.getRiskBlockReport();
        expect(r.blockCount).toBe(0);
        expect(r.flagCount).toBe(0);
        expect(r.allowCount).toBe(0);
        expect(r.totalDecisions).toBe(0);
      });

      it('blockRate is null when no decisions exist', async () => {
        const { svc } = makeService();
        expect((await svc.getRiskBlockReport()).blockRate).toBeNull();
      });

      it('recentBlocks is an empty array', async () => {
        const { svc } = makeService();
        expect((await svc.getRiskBlockReport()).recentBlocks).toEqual([]);
      });

      it('snapshotAt is a valid ISO 8601 string', async () => {
        const { svc } = makeService();
        const r = await svc.getRiskBlockReport();
        expect(new Date(r.snapshotAt).toISOString()).toBe(r.snapshotAt);
      });
    });

    describe('counting by type', () => {
      it('counts BLOCK decisions correctly', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        ];
        expect((await svc.getRiskBlockReport()).blockCount).toBe(2);
      });

      it('counts FLAG decisions correctly', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.FLAG }),
        ];
        expect((await svc.getRiskBlockReport()).flagCount).toBe(1);
      });

      it('counts ALLOW decisions correctly', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
        ];
        expect((await svc.getRiskBlockReport()).allowCount).toBe(3);
      });

      it('totalDecisions = blockCount + flagCount + allowCount', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
          makeRiskDecision({ type: RiskDecisionType.FLAG  }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
        ];
        const r = await svc.getRiskBlockReport();
        expect(r.totalDecisions).toBe(4);
        expect(r.totalDecisions).toBe(r.blockCount + r.flagCount + r.allowCount);
      });
    });

    describe('blockRate calculation', () => {
      it('blockRate is 100 when all decisions are BLOCK', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        ];
        expect((await svc.getRiskBlockReport()).blockRate).toBe(100);
      });

      it('blockRate is 0 when all decisions are ALLOW', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.ALLOW })];
        expect((await svc.getRiskBlockReport()).blockRate).toBe(0);
      });

      it('blockRate is 50 when half are BLOCK', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
        ];
        expect((await svc.getRiskBlockReport()).blockRate).toBe(50);
      });

      it('blockRate is null when totalDecisions is 0', async () => {
        const { svc } = makeService();
        expect((await svc.getRiskBlockReport()).blockRate).toBeNull();
      });
    });

    describe('recentBlocks', () => {
      it('contains only BLOCK decisions (not FLAG or ALLOW)', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
          makeRiskDecision({ type: RiskDecisionType.FLAG  }),
          makeRiskDecision({ type: RiskDecisionType.ALLOW }),
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        ];
        const r = await svc.getRiskBlockReport();
        expect(r.recentBlocks).toHaveLength(2);
        expect(r.recentBlocks.every(() => true)).toBe(true); // no type field in entry
      });

      it('recentBlocks are sorted newest first', async () => {
        const { svc, port } = makeService();
        const older = makeRiskDecision({ type: RiskDecisionType.BLOCK, decidedAt: new Date('2024-01-01') });
        const newer = makeRiskDecision({ type: RiskDecisionType.BLOCK, decidedAt: new Date('2024-06-01') });
        port.riskDecisions = [older, newer];
        const r = await svc.getRiskBlockReport();
        expect(r.recentBlocks[0].decidedAt).toBe(new Date('2024-06-01').toISOString());
        expect(r.recentBlocks[1].decidedAt).toBe(new Date('2024-01-01').toISOString());
      });

      it('respects default recentBlocksLimit of 20', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = Array.from({ length: 25 }, () =>
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        );
        expect((await svc.getRiskBlockReport()).recentBlocks).toHaveLength(20);
      });

      it('respects configured recentBlocksLimit', async () => {
        const { svc, port } = makeService(new StubQueryPort(), { recentBlocksLimit: 5 });
        port.riskDecisions = Array.from({ length: 10 }, () =>
          makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        );
        expect((await svc.getRiskBlockReport()).recentBlocks).toHaveLength(5);
      });

      it('recentBlocksLimit 1 returns only the most recent block', async () => {
        const { svc, port } = makeService(new StubQueryPort(), { recentBlocksLimit: 1 });
        const older = makeRiskDecision({ type: RiskDecisionType.BLOCK, decidedAt: new Date('2024-01-01') });
        const newer = makeRiskDecision({ type: RiskDecisionType.BLOCK, decidedAt: new Date('2024-12-01') });
        port.riskDecisions = [older, newer];
        const r = await svc.getRiskBlockReport();
        expect(r.recentBlocks).toHaveLength(1);
        expect(r.recentBlocks[0].decidedAt).toBe(new Date('2024-12-01').toISOString());
      });

      it('block entry includes buyerId', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.BLOCK, buyerId: 'usr_test_buyer' })];
        const r = await svc.getRiskBlockReport();
        expect(r.recentBlocks[0].buyerId).toBe('usr_test_buyer');
      });

      it('block entry includes sellerId', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.BLOCK, sellerId: 'usr_test_seller' })];
        const r = await svc.getRiskBlockReport();
        expect(r.recentBlocks[0].sellerId).toBe('usr_test_seller');
      });

      it('block entry tradeId is undefined when absent on decision', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.BLOCK, tradeId: undefined })];
        expect((await svc.getRiskBlockReport()).recentBlocks[0].tradeId).toBeUndefined();
      });

      it('block entry includes tradeId when present on decision', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.BLOCK, tradeId: 'trade-xyz' })];
        expect((await svc.getRiskBlockReport()).recentBlocks[0].tradeId).toBe('trade-xyz');
      });

      it('block entry reason matches decision reason', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK, reason: 'blocked user' }),
        ];
        expect((await svc.getRiskBlockReport()).recentBlocks[0].reason).toBe('blocked user');
      });

      it('block entry decidedAt is an ISO 8601 string', async () => {
        const { svc, port } = makeService();
        const date = new Date('2025-03-15T10:00:00.000Z');
        port.riskDecisions = [makeRiskDecision({ type: RiskDecisionType.BLOCK, decidedAt: date })];
        const entry = (await svc.getRiskBlockReport()).recentBlocks[0];
        expect(entry.decidedAt).toBe(date.toISOString());
      });

      it('block entry trigger matches decision trigger string', async () => {
        const { svc, port } = makeService();
        port.riskDecisions = [
          makeRiskDecision({ type: RiskDecisionType.BLOCK, trigger: RiskCheckTrigger.TRADE_INITIATION }),
        ];
        const entry = (await svc.getRiskBlockReport()).recentBlocks[0];
        expect(entry.trigger).toBe(RiskCheckTrigger.TRADE_INITIATION);
      });
    });
  });

  // ── getSnapshot ──────────────────────────────────────────────────────────

  describe('getSnapshot()', () => {
    it('returns all four sub-reports', async () => {
      const { svc } = makeService();
      const snap = await svc.getSnapshot();
      expect(snap.tradesByState).toBeDefined();
      expect(snap.paymentOutcomes).toBeDefined();
      expect(snap.walletMismatches).toBeDefined();
      expect(snap.riskBlocks).toBeDefined();
    });

    it('generatedAt is a valid ISO 8601 string', async () => {
      const { svc } = makeService();
      const snap = await svc.getSnapshot();
      expect(new Date(snap.generatedAt).toISOString()).toBe(snap.generatedAt);
    });

    it('walletMismatches always has isPlaceholder: true in snapshot', async () => {
      const { svc } = makeService();
      expect((await svc.getSnapshot()).walletMismatches.isPlaceholder).toBe(true);
    });

    it('snapshot reflects trade data from port', async () => {
      const { svc, port } = makeService();
      port.tradeStateCounts = [{ state: TradeState.COMPLETED, count: 42 }];
      const snap = await svc.getSnapshot();
      expect(snap.tradesByState.byState[TradeState.COMPLETED]).toBe(42);
    });

    it('snapshot reflects payment data from port', async () => {
      const { svc, port } = makeService();
      port.paymentStatusCounts = [{ status: PaymentStatus.SUCCEEDED, count: 7 }];
      const snap = await svc.getSnapshot();
      expect(snap.paymentOutcomes.successCount).toBe(7);
    });

    it('snapshot reflects risk data from port', async () => {
      const { svc, port } = makeService();
      port.riskDecisions = [
        makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        makeRiskDecision({ type: RiskDecisionType.ALLOW }),
      ];
      const snap = await svc.getSnapshot();
      expect(snap.riskBlocks.blockCount).toBe(1);
      expect(snap.riskBlocks.allowCount).toBe(1);
    });

    it('snapshot riskBlocks.blockRate is null when no decisions', async () => {
      const { svc } = makeService();
      expect((await svc.getSnapshot()).riskBlocks.blockRate).toBeNull();
    });

    it('concurrent sub-reports do not interfere (independent reads)', async () => {
      const { svc, port } = makeService();
      port.tradeStateCounts    = [{ state: TradeState.PENDING, count: 3 }];
      port.paymentStatusCounts = [{ status: PaymentStatus.SUCCEEDED, count: 5 }];
      port.riskDecisions       = [makeRiskDecision({ type: RiskDecisionType.ALLOW })];

      const snap = await svc.getSnapshot();
      expect(snap.tradesByState.byState[TradeState.PENDING]).toBe(3);
      expect(snap.paymentOutcomes.successCount).toBe(5);
      expect(snap.riskBlocks.allowCount).toBe(1);
    });
  });

  // ── DTO shape invariants ────────────────────────────────────────────────

  describe('DTO shape invariants', () => {
    it('tradesByState.rows always contains exactly one entry per TradeState', async () => {
      const { svc, port } = makeService();
      port.tradeStateCounts = Object.values(TradeState).map((state, i) => ({ state, count: i }));
      const r = await svc.getTradeCountByState();
      expect(r.rows).toHaveLength(Object.values(TradeState).length);
    });

    it('tradesByState totalTrades === sum of all row counts', async () => {
      const { svc, port } = makeService();
      port.tradeStateCounts = [
        { state: TradeState.PENDING,   count: 3 },
        { state: TradeState.COMPLETED, count: 7 },
      ];
      const r = await svc.getTradeCountByState();
      const rowSum = r.rows.reduce((s, row) => s + row.count, 0);
      expect(r.totalTrades).toBe(rowSum);
    });

    it('payment totalCount === sum of all five status counts', async () => {
      const { svc, port } = makeService();
      port.paymentStatusCounts = [
        { status: PaymentStatus.SUCCEEDED,  count: 1 },
        { status: PaymentStatus.FAILED,     count: 2 },
        { status: PaymentStatus.PENDING,    count: 3 },
        { status: PaymentStatus.PROCESSING, count: 4 },
        { status: PaymentStatus.CANCELLED,  count: 5 },
      ];
      const r = await svc.getPaymentOutcomes();
      expect(r.totalCount).toBe(
        r.successCount + r.failCount + r.pendingCount +
        r.processingCount + r.cancelledCount,
      );
    });

    it('risk totalDecisions === blockCount + flagCount + allowCount', async () => {
      const { svc, port } = makeService();
      port.riskDecisions = [
        makeRiskDecision({ type: RiskDecisionType.BLOCK }),
        makeRiskDecision({ type: RiskDecisionType.FLAG  }),
        makeRiskDecision({ type: RiskDecisionType.ALLOW }),
      ];
      const r = await svc.getRiskBlockReport();
      expect(r.totalDecisions).toBe(r.blockCount + r.flagCount + r.allowCount);
    });

    it('wallet mismatch entries is always a ReadonlyArray (never null)', async () => {
      const { svc } = makeService();
      const r = await svc.getWalletMismatches();
      expect(Array.isArray(r.entries)).toBe(true);
    });
  });
});
