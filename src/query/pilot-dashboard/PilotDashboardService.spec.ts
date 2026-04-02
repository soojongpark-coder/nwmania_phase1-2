import { PilotDashboardService }            from './PilotDashboardService';
import { InMemoryTradeRepository }          from '../../domains/trade/infrastructure/persistence/InMemoryTradeRepository';
import { InMemoryPaymentRequestRepository } from '../../domains/payment/infrastructure/persistence/InMemoryPaymentRequestRepository';
import { InMemoryWalletRepository }         from '../../domains/wallet/infrastructure/persistence/InMemoryWalletRepository';
import { InMemoryWalletReservationRepository } from '../../domains/wallet/infrastructure/persistence/InMemoryWalletReservationRepository';
import { InMemoryDisputeRepository }        from '../../domains/dispute/infrastructure/persistence/InMemoryDisputeRepository';
import { InMemoryDualWriteReconciliationLog } from '../../infrastructure/dual-write/DualWriteReconciliation';
import { InMemoryAuditEventStore }          from '../../infrastructure/audit/InMemoryAuditEventStore';
import { InMemoryCorrectionLogRepository }  from '../../application/admin/corrections/InMemoryCorrectionLogRepository';
import { Trade }                            from '../../domains/trade/domain/entities/Trade.entity';
import { Dispute }                          from '../../domains/dispute/domain/entities/Dispute.entity';
import { TradeType }                        from '../../domains/trade/domain/enums/TradeType.enum';
import { TradeState }                       from '../../domains/trade/domain/enums/TradeState.enum';
import { DisputeReason }                    from '../../domains/dispute/domain/enums/DisputeReason.enum';
import { AdminCorrectionResult }            from '../../application/admin/corrections/IAdminCorrectionAction';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORR = 'test';

async function seedTrade(repo: InMemoryTradeRepository, state: TradeState): Promise<Trade> {
  const t = Trade.create({
    buyerId: 'buyer', sellerId: 'seller',
    type: TradeType.ITEM_FOR_CASH, correlationId: CORR,
  });
  if (state !== TradeState.PENDING) {
    t.initiatePayment(CORR);
    if (state === TradeState.IN_PAYMENT) { t.pullDomainEvents(); await repo.save(t); return t; }
    t.markPaymentFailed(CORR);
    if (state === TradeState.PAYMENT_FAILED) { t.pullDomainEvents(); await repo.save(t); return t; }
    t.retryPayment(CORR);
    t.enterEscrow(CORR);
    if (state === TradeState.IN_ESCROW) { t.pullDomainEvents(); await repo.save(t); return t; }
    if (state === TradeState.COMPLETED) { t.confirmDelivery(CORR); }
    if (state === TradeState.CANCELLED) { t.cancel('reason', CORR); }
    if (state === TradeState.DISPUTED) { t.raiseDispute('buyer', 'r', CORR); }
  }
  t.pullDomainEvents();
  await repo.save(t);
  return t;
}

function makeAuditEvent(statusCode: number, overrides: Record<string, unknown> = {}) {
  return {
    eventId:       `evt-${Math.random().toString(36).slice(2)}`,
    timestamp:     new Date().toISOString(),
    method:        'GET',
    path:          '/api/v1/admin/trades/123',
    statusCode,
    userId:        'anonymous',
    ip:            '127.0.0.1',
    userAgent:     'test',
    durationMs:    10,
    correlationId: 'corr-1',
    ...overrides,
  };
}

function makeCorrectionResult(overrides: Partial<AdminCorrectionResult> = {}): AdminCorrectionResult {
  return {
    correctionId: `corr-${Math.random().toString(36).slice(2)}`,
    actionType:   'TRIGGER_RECOMPUTE',
    status:       'COMPLETED',
    targetId:     'trade-1',
    targetType:   'trade',
    initiatedBy:  'admin-1',
    summary:      'Recompute triggered',
    severity:     'MEDIUM',
    executedAt:   new Date().toISOString(),
    correlationId: 'corr-1',
    ...overrides,
  };
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let tradeRepo:   InMemoryTradeRepository;
let paymentRepo: InMemoryPaymentRequestRepository;
let walletRepo:  InMemoryWalletRepository;
let resRepo:     InMemoryWalletReservationRepository;
let disputeRepo: InMemoryDisputeRepository;
let reconLog:    InMemoryDualWriteReconciliationLog;
let auditStore:  InMemoryAuditEventStore;
let correctionLog: InMemoryCorrectionLogRepository;
let service:     PilotDashboardService;

beforeEach(() => {
  tradeRepo     = new InMemoryTradeRepository();
  paymentRepo   = new InMemoryPaymentRequestRepository();
  walletRepo    = new InMemoryWalletRepository();
  resRepo       = new InMemoryWalletReservationRepository();
  disputeRepo   = new InMemoryDisputeRepository();
  reconLog      = new InMemoryDualWriteReconciliationLog();
  auditStore    = new InMemoryAuditEventStore();
  correctionLog = new InMemoryCorrectionLogRepository();
  service       = new PilotDashboardService(
    tradeRepo, paymentRepo, walletRepo, resRepo, disputeRepo,
    reconLog,       // reconLog
    undefined,      // logger
    auditStore,     // auditEventStore
    correctionLog,  // correctionLog
  );
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('PilotDashboardService', () => {
  describe('empty system', () => {
    it('returns a healthy dashboard with all zeros', async () => {
      const d = await service.generate();

      expect(d.isHealthy).toBe(true);
      expect(d.tradesByState.totalActive).toBe(0);
      expect(d.tradesByState.totalTerminal).toBe(0);
      expect(d.paymentFailures.failedCount).toBe(0);
      expect(d.reconciliation.needsReconciliation).toBe(0);
      expect(d.danglingReservations.danglingCount).toBe(0);
      expect(d.disputeCounts.totalOpen).toBe(0);
      expect(d.walletViolations.walletsViolated).toBe(0);
      expect(d.authorizationFailures.totalAuthFailures).toBe(0);
      expect(d.authorizationFailures.total401).toBe(0);
      expect(d.authorizationFailures.total403).toBe(0);
      expect(d.authorizationFailures.total429).toBe(0);
      expect(d.authorizationFailures.recentFailures).toEqual([]);
      expect(d.adminActions.totalActions).toBe(0);
      expect(d.adminActions.recentActions).toEqual([]);
      expect(d.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(d.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  describe('trades by state', () => {
    it('counts trades in each state', async () => {
      await seedTrade(tradeRepo, TradeState.PENDING);
      await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      await seedTrade(tradeRepo, TradeState.COMPLETED);

      const d = await service.generate();

      expect(d.tradesByState.pending).toBe(1);
      expect(d.tradesByState.inEscrow).toBe(2);
      expect(d.tradesByState.completed).toBe(1);
      expect(d.tradesByState.totalActive).toBe(3);
      expect(d.tradesByState.totalTerminal).toBe(1);
    });
  });

  describe('dispute counts', () => {
    it('counts disputes by state', async () => {
      const d1 = Dispute.raise({
        tradeId: 'trade-1', raisedByUserId: 'buyer', againstUserId: 'seller',
        reason: DisputeReason.ITEM_NOT_DELIVERED, description: 'missing',
        correlationId: CORR,
      });
      d1.pullDomainEvents();
      await disputeRepo.save(d1);

      const d2 = Dispute.raise({
        tradeId: 'trade-2', raisedByUserId: 'buyer', againstUserId: 'seller',
        reason: DisputeReason.OTHER, description: 'other',
        correlationId: CORR,
      });
      d2.startReview('admin', CORR);
      d2.pullDomainEvents();
      await disputeRepo.save(d2);

      const dash = await service.generate();

      expect(dash.disputeCounts.raised).toBe(1);
      expect(dash.disputeCounts.underReview).toBe(1);
      expect(dash.disputeCounts.totalOpen).toBe(2);
    });
  });

  describe('reconciliation', () => {
    it('counts reconciliation entries by status', async () => {
      await reconLog.save({
        reconciliationId: 'r1', operationId: 'op1', operationName: 'trade.create',
        entityType: 'trade', entityId: 'e1', correlationId: 'c1',
        primaryStatus: 'SUCCESS', secondaryStatus: 'FAILED', secondaryError: 'err',
        retryAttempts: 2, retrySucceeded: false, status: 'NEEDS_RECONCILIATION',
        createdAt: new Date().toISOString(),
      });
      await reconLog.save({
        reconciliationId: 'r2', operationId: 'op2', operationName: 'trade.create',
        entityType: 'trade', entityId: 'e2', correlationId: 'c2',
        primaryStatus: 'SUCCESS', secondaryStatus: 'SUCCESS', secondaryError: '',
        retryAttempts: 1, retrySucceeded: true, status: 'RESOLVED',
        createdAt: new Date().toISOString(),
      });

      const d = await service.generate();

      expect(d.reconciliation.needsReconciliation).toBe(1);
      expect(d.reconciliation.resolved).toBe(1);
      expect(d.reconciliation.total).toBe(2);
      expect(d.isHealthy).toBe(false); // needsReconciliation > 0
    });
  });

  describe('authorization failures', () => {
    it('counts 401, 403, 429 events separately', async () => {
      auditStore.append(makeAuditEvent(401));
      auditStore.append(makeAuditEvent(401));
      auditStore.append(makeAuditEvent(403));
      auditStore.append(makeAuditEvent(429));
      auditStore.append(makeAuditEvent(200)); // not captured by this block

      const d = await service.generate();

      expect(d.authorizationFailures.total401).toBe(2);
      expect(d.authorizationFailures.total403).toBe(1);
      expect(d.authorizationFailures.total429).toBe(1);
      expect(d.authorizationFailures.totalAuthFailures).toBe(3); // 401 + 403
    });

    it('returns recent failures ordered by timestamp DESC (newest first)', async () => {
      auditStore.append(makeAuditEvent(401, { timestamp: '2026-04-01T10:00:00Z', path: '/first' }));
      auditStore.append(makeAuditEvent(403, { timestamp: '2026-04-01T11:00:00Z', path: '/second' }));
      auditStore.append(makeAuditEvent(401, { timestamp: '2026-04-01T12:00:00Z', path: '/third' }));

      const d = await service.generate();

      expect(d.authorizationFailures.recentFailures.length).toBe(3);
      // InMemoryAuditEventStore.findByStatusCodes iterates in reverse, so newest first.
      expect(d.authorizationFailures.recentFailures[0].path).toBe('/third');
      expect(d.authorizationFailures.recentFailures[2].path).toBe('/first');
    });

    it('limits recent failures to 20', async () => {
      for (let i = 0; i < 30; i++) {
        auditStore.append(makeAuditEvent(401));
      }

      const d = await service.generate();

      expect(d.authorizationFailures.total401).toBe(30);
      expect(d.authorizationFailures.recentFailures.length).toBe(20);
    });

    it('returns empty when no audit store configured', async () => {
      const serviceNoStore = new PilotDashboardService(
        tradeRepo, paymentRepo, walletRepo, resRepo, disputeRepo,
      );

      const d = await serviceNoStore.generate();

      expect(d.authorizationFailures.totalAuthFailures).toBe(0);
      expect(d.authorizationFailures.recentFailures).toEqual([]);
    });
  });

  describe('admin actions', () => {
    it('counts correction actions by status, action type, and severity', async () => {
      await correctionLog.save(makeCorrectionResult({
        actionType: 'TRIGGER_RECOMPUTE', status: 'COMPLETED', severity: 'MEDIUM',
      }));
      await correctionLog.save(makeCorrectionResult({
        actionType: 'TRIGGER_RECOMPUTE', status: 'FAILED', severity: 'MEDIUM',
      }));
      await correctionLog.save(makeCorrectionResult({
        actionType: 'REQUEST_RECONCILIATION', status: 'COMPLETED', severity: 'HIGH',
      }));

      const d = await service.generate();

      expect(d.adminActions.totalActions).toBe(3);
      expect(d.adminActions.byStatus['COMPLETED']).toBe(2);
      expect(d.adminActions.byStatus['FAILED']).toBe(1);
      expect(d.adminActions.byActionType['TRIGGER_RECOMPUTE']).toBe(2);
      expect(d.adminActions.byActionType['REQUEST_RECONCILIATION']).toBe(1);
      expect(d.adminActions.bySeverity['MEDIUM']).toBe(2);
      expect(d.adminActions.bySeverity['HIGH']).toBe(1);
    });

    it('returns recent actions ordered by executedAt DESC', async () => {
      await correctionLog.save(makeCorrectionResult({
        correctionId: 'first', executedAt: '2026-04-01T10:00:00Z',
      }));
      await correctionLog.save(makeCorrectionResult({
        correctionId: 'second', executedAt: '2026-04-01T12:00:00Z',
      }));

      const d = await service.generate();

      expect(d.adminActions.recentActions.length).toBe(2);
      expect(d.adminActions.recentActions[0].correctionId).toBe('second');
      expect(d.adminActions.recentActions[1].correctionId).toBe('first');
    });

    it('limits recent actions to 20', async () => {
      for (let i = 0; i < 25; i++) {
        await correctionLog.save(makeCorrectionResult({ correctionId: `c-${i}` }));
      }

      const d = await service.generate();

      expect(d.adminActions.totalActions).toBe(25);
      expect(d.adminActions.recentActions.length).toBe(20);
    });

    it('returns empty when no correction log configured', async () => {
      const serviceNoLog = new PilotDashboardService(
        tradeRepo, paymentRepo, walletRepo, resRepo, disputeRepo,
      );

      const d = await serviceNoLog.generate();

      expect(d.adminActions.totalActions).toBe(0);
      expect(d.adminActions.recentActions).toEqual([]);
    });
  });

  describe('isHealthy', () => {
    it('false when any metric block has issues', async () => {
      await reconLog.save({
        reconciliationId: 'r1', operationId: 'op1', operationName: 'x',
        entityType: 'trade', entityId: 'e1', correlationId: 'c1',
        primaryStatus: 'SUCCESS', secondaryStatus: 'FAILED', secondaryError: 'err',
        retryAttempts: 0, retrySucceeded: false, status: 'NEEDS_RECONCILIATION',
        createdAt: new Date().toISOString(),
      });

      const d = await service.generate();
      expect(d.isHealthy).toBe(false);
    });
  });

  describe('JSON serialisable', () => {
    it('output is fully JSON-serialisable', async () => {
      await seedTrade(tradeRepo, TradeState.IN_ESCROW);
      auditStore.append(makeAuditEvent(403));
      await correctionLog.save(makeCorrectionResult());

      const d    = await service.generate();
      const json = JSON.parse(JSON.stringify(d));

      expect(json.tradesByState.inEscrow).toBe(1);
      expect(json.authorizationFailures.total403).toBe(1);
      expect(json.adminActions.totalActions).toBe(1);
      expect(json.generatedAt).toBeTruthy();
    });
  });
});
