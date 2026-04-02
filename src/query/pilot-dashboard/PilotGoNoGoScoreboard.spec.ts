import {
  evaluateGoNoGo,
  StaticCheckInputs,
  PilotGoNoGoScoreboard,
} from './PilotGoNoGoScoreboard';
import { PilotDashboardReadModel } from './PilotDashboardReadModel';

// ─── Helpers ────────────────────────────────────────────────────────────────

const ALL_READY_STATICS: StaticCheckInputs = {
  hasRealDatabase:      true,
  hasAuthMigrated:      true,
  hasTlsTermination:    true,
  hasProductionSecret:  true,
  hasSmtpConfigured:    true,
  esmBuildOrTsx:        true,
  listingRoutesMounted: true,
  disputeRoutesMounted: true,
};

const HEALTHY_DASHBOARD: PilotDashboardReadModel = {
  tradesByState: {
    pending: 0, inPayment: 0, paymentFailed: 0,
    inEscrow: 3, waitingSeller: 1, disputed: 0,
    suspended: 0, completed: 10, cancelled: 2, cancelledExpired: 0,
    totalActive: 4, totalTerminal: 12,
  },
  paymentFailures: {
    failedCount: 0, pendingCount: 1, succeededCount: 13,
    failureRate: 0, sampleFailedIds: [],
  },
  reconciliation: {
    needsReconciliation: 0, resolved: 0, total: 0, sampleEntityIds: [],
  },
  danglingReservations: {
    danglingCount: 0, totalActive: 0, sampleIds: [],
  },
  disputeCounts: {
    raised: 0, underReview: 0, evidenceRequested: 0,
    resolvedBuyer: 2, resolvedSeller: 1, cancelled: 0,
    totalOpen: 0, totalResolved: 3,
  },
  walletViolations: {
    walletsChecked: 15, walletsHealthy: 15, walletsViolated: 0, violations: [],
  },
  authorizationFailures: {
    total401: 0, total403: 0, total429: 0,
    totalAuthFailures: 0, recentFailures: [],
  },
  adminActions: {
    totalActions: 0, byStatus: {}, byActionType: {}, bySeverity: {},
    recentActions: [],
  },
  isHealthy: true,
  generatedAt: new Date().toISOString(),
  durationMs: 30,
};

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('PilotGoNoGoScoreboard', () => {
  describe('all green — full GO', () => {
    it('returns GO when all statics ready and dashboard healthy', () => {
      const board = evaluateGoNoGo(ALL_READY_STATICS, HEALTHY_DASHBOARD);

      expect(board.overallVerdict).toBe('GO');
      expect(board.summary.blockingNoGo).toBe(0);
      expect(board.summary.noGo).toBe(0);
      expect(board.summary.go).toBeGreaterThan(20);
    });
  });

  describe('missing database — NO_GO', () => {
    it('blocks when no real database', () => {
      const board = evaluateGoNoGo(
        { ...ALL_READY_STATICS, hasRealDatabase: false },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('NO_GO');
      expect(board.summary.blockingNoGo).toBeGreaterThanOrEqual(1);
      const dbItem = board.items.find((i) => i.id === 'INFRA_DB');
      expect(dbItem!.verdict).toBe('NO_GO');
      expect(dbItem!.blocking).toBe(true);
    });
  });

  describe('missing TLS — NO_GO', () => {
    it('blocks when no TLS termination', () => {
      const board = evaluateGoNoGo(
        { ...ALL_READY_STATICS, hasTlsTermination: false },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('NO_GO');
      const tlsItem = board.items.find((i) => i.id === 'SEC_TLS');
      expect(tlsItem!.verdict).toBe('NO_GO');
    });
  });

  describe('missing auth secret — NO_GO', () => {
    it('blocks when auth secret is dev default', () => {
      const board = evaluateGoNoGo(
        { ...ALL_READY_STATICS, hasProductionSecret: false },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('NO_GO');
      const item = board.items.find((i) => i.id === 'SEC_AUTH_SECRET');
      expect(item!.verdict).toBe('NO_GO');
    });
  });

  describe('missing SMTP — CONDITIONAL (not blocking)', () => {
    it('is conditional but not blocking', () => {
      const board = evaluateGoNoGo(
        { ...ALL_READY_STATICS, hasSmtpConfigured: false },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('CONDITIONAL');
      const item = board.items.find((i) => i.id === 'INFRA_SMTP');
      expect(item!.verdict).toBe('CONDITIONAL');
      expect(item!.blocking).toBe(false);
    });
  });

  describe('missing listing routes — CONDITIONAL', () => {
    it('notes routes not mounted but does not block', () => {
      const board = evaluateGoNoGo(
        { ...ALL_READY_STATICS, listingRoutesMounted: false },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('CONDITIONAL');
      const item = board.items.find((i) => i.id === 'OPS_LISTING_ROUTES');
      expect(item!.verdict).toBe('CONDITIONAL');
    });
  });

  describe('dangling reservations in dashboard — NO_GO', () => {
    it('blocks when dangling reservations detected', () => {
      const dashboard = {
        ...HEALTHY_DASHBOARD,
        danglingReservations: { danglingCount: 3, totalActive: 0, sampleIds: ['r1', 'r2', 'r3'] },
      };

      const board = evaluateGoNoGo(ALL_READY_STATICS, dashboard);

      expect(board.overallVerdict).toBe('NO_GO');
      const item = board.items.find((i) => i.id === 'RT_DANGLING');
      expect(item!.verdict).toBe('NO_GO');
    });
  });

  describe('wallet violations — NO_GO', () => {
    it('blocks when wallet invariants violated', () => {
      const dashboard = {
        ...HEALTHY_DASHBOARD,
        walletViolations: {
          walletsChecked: 10, walletsHealthy: 9, walletsViolated: 1,
          violations: [{ walletId: 'w1', codes: ['BALANCE_LEDGER_AVAILABLE'] }],
        },
      };

      const board = evaluateGoNoGo(ALL_READY_STATICS, dashboard);

      expect(board.overallVerdict).toBe('NO_GO');
      const item = board.items.find((i) => i.id === 'RT_WALLET');
      expect(item!.verdict).toBe('NO_GO');
    });
  });

  describe('reconciliation issues — NO_GO', () => {
    it('blocks when unresolved reconciliation items exist', () => {
      const dashboard = {
        ...HEALTHY_DASHBOARD,
        reconciliation: { needsReconciliation: 2, resolved: 1, total: 3, sampleEntityIds: ['e1'] },
      };

      const board = evaluateGoNoGo(ALL_READY_STATICS, dashboard);

      expect(board.overallVerdict).toBe('NO_GO');
      const item = board.items.find((i) => i.id === 'RT_RECON');
      expect(item!.verdict).toBe('NO_GO');
    });
  });

  describe('disputed trades — CONDITIONAL', () => {
    it('warns but does not block when disputed trades exist', () => {
      const dashboard = {
        ...HEALTHY_DASHBOARD,
        tradesByState: { ...HEALTHY_DASHBOARD.tradesByState, disputed: 2 },
      };

      const board = evaluateGoNoGo(ALL_READY_STATICS, dashboard);

      expect(board.overallVerdict).toBe('CONDITIONAL');
      const item = board.items.find((i) => i.id === 'RT_STUCK');
      expect(item!.verdict).toBe('CONDITIONAL');
      expect(item!.blocking).toBe(false);
    });
  });

  describe('summary counts', () => {
    it('counts all items correctly', () => {
      const board = evaluateGoNoGo(ALL_READY_STATICS, HEALTHY_DASHBOARD);

      expect(board.summary.total).toBe(board.items.length);
      expect(board.summary.go + board.summary.noGo + board.summary.conditional).toBe(board.summary.total);
    });
  });

  describe('timestamp', () => {
    it('includes ISO timestamp', () => {
      const board = evaluateGoNoGo(ALL_READY_STATICS, HEALTHY_DASHBOARD);
      expect(board.evaluatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  describe('multiple NO_GO statics', () => {
    it('accumulates all blocking items', () => {
      const board = evaluateGoNoGo(
        {
          hasRealDatabase: false, hasAuthMigrated: false,
          hasTlsTermination: false, hasProductionSecret: false,
          hasSmtpConfigured: false, esmBuildOrTsx: false,
          listingRoutesMounted: false, disputeRoutesMounted: false,
        },
        HEALTHY_DASHBOARD,
      );

      expect(board.overallVerdict).toBe('NO_GO');
      expect(board.summary.blockingNoGo).toBeGreaterThanOrEqual(4);
      expect(board.summary.noGo).toBeGreaterThanOrEqual(4);
    });
  });
});
