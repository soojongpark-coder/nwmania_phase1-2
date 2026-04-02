import { DualWriteOrchestrator }      from './DualWriteOrchestrator';
import { IDualWriteStrategy }        from './IDualWriteStrategy';
import { DualWriteOperationDescriptor } from './DualWriteModels';
import { IFeatureFlagService }       from '../feature-flags/IFeatureFlagService';
import { InMemoryDualWriteReconciliationLog } from './DualWriteReconciliation';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeDescriptor(overrides: Partial<DualWriteOperationDescriptor> = {}): DualWriteOperationDescriptor {
  return {
    operationName: 'trade.create',
    entityType:    'trade',
    entityId:      'trade-001',
    correlationId: 'corr-001',
    ...overrides,
  };
}

/** Stub feature flag service. */
function flagService(enabled: boolean): IFeatureFlagService {
  return {
    isEnabled:        () => enabled,
    isEnabledForUser: () => enabled,
  } as IFeatureFlagService;
}

/** Stub strategy where both writes succeed. */
function successStrategy(): IDualWriteStrategy<string, string> {
  return {
    writePrimary:   async (input) => `primary:${input}`,
    writeSecondary: async (input) => `secondary:${input}`,
  };
}

/** Strategy where primary succeeds, secondary fails. */
function secondaryFailStrategy(): IDualWriteStrategy<string, string> {
  return {
    writePrimary:   async (input) => `primary:${input}`,
    writeSecondary: async ()      => { throw new Error('Legacy DB down'); },
  };
}

/** Strategy where primary fails. */
function primaryFailStrategy(): IDualWriteStrategy<string, string> {
  return {
    writePrimary:   async () => { throw new Error('New platform DB down'); },
    writeSecondary: async (input) => `secondary:${input}`,
  };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('DualWriteOrchestrator', () => {
  // ─── Dual-write OFF (default) ─────────────────────────────────────────

  describe('dual-write OFF (flag disabled)', () => {
    it('writes only to primary, skips secondary', async () => {
      const orch = new DualWriteOrchestrator(flagService(false));
      let secondaryCalled = false;
      const strategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async (input) => `p:${input}`,
        writeSecondary: async () => { secondaryCalled = true; return 'should not run'; },
      };

      const outcome = await orch.execute(strategy, 'data', makeDescriptor());

      expect(outcome.dualWriteActive).toBe(false);
      expect(outcome.primarySucceeded).toBe(true);
      expect(outcome.secondary.status).toBe('SKIPPED');
      expect(secondaryCalled).toBe(false);
    });

    it('returns primary result', async () => {
      const orch    = new DualWriteOrchestrator(flagService(false));
      const outcome = await orch.execute(successStrategy(), 'mydata', makeDescriptor());

      expect(outcome.primaryResult).toBe('primary:mydata');
    });
  });

  // ─── Dual-write ON — both succeed ─────────────────────────────────────

  describe('dual-write ON — both succeed', () => {
    it('writes to both systems', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.dualWriteActive).toBe(true);
      expect(outcome.primary.status).toBe('SUCCESS');
      expect(outcome.secondary.status).toBe('SUCCESS');
      expect(outcome.bothSucceeded).toBe(true);
    });

    it('returns primary result (not secondary)', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.primaryResult).toBe('primary:data');
    });
  });

  // ─── Dual-write ON — secondary fails ──────────────────────────────────

  describe('dual-write ON — secondary fails', () => {
    it('primary still succeeds', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(secondaryFailStrategy(), 'data', makeDescriptor());

      expect(outcome.primarySucceeded).toBe(true);
      expect(outcome.secondary.status).toBe('FAILED');
      expect(outcome.bothSucceeded).toBe(false);
    });

    it('captures the secondary error message', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(secondaryFailStrategy(), 'data', makeDescriptor());

      expect(outcome.secondary.error).toBe('Legacy DB down');
    });

    it('does NOT rollback primary on secondary failure', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(secondaryFailStrategy(), 'data', makeDescriptor());

      // Primary result is still available.
      expect(outcome.primaryResult).toBe('primary:data');
      expect(outcome.primarySucceeded).toBe(true);
    });
  });

  // ─── Primary fails ────────────────────────────────────────────────────

  describe('primary fails', () => {
    it('skips secondary when primary fails', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(primaryFailStrategy(), 'data', makeDescriptor());

      expect(outcome.primarySucceeded).toBe(false);
      expect(outcome.primary.status).toBe('FAILED');
      expect(outcome.primary.error).toBe('New platform DB down');
      expect(outcome.secondary.status).toBe('SKIPPED');
      expect(outcome.bothSucceeded).toBe(false);
    });

    it('primaryResult is undefined on failure', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(primaryFailStrategy(), 'data', makeDescriptor());

      expect(outcome.primaryResult).toBeUndefined();
    });
  });

  // ─── Feature flag service failure ─────────────────────────────────────

  describe('feature flag service failure', () => {
    it('defaults to OFF when flag service throws', async () => {
      const brokenFlags: IFeatureFlagService = {
        isEnabled:        () => { throw new Error('Flag service unreachable'); },
        isEnabledForUser: () => { throw new Error('Flag service unreachable'); },
      } as IFeatureFlagService;

      const orch    = new DualWriteOrchestrator(brokenFlags);
      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.dualWriteActive).toBe(false);
      expect(outcome.secondary.status).toBe('SKIPPED');
    });
  });

  // ─── Operation metadata ───────────────────────────────────────────────

  describe('operation metadata', () => {
    it('generates a unique operationId', async () => {
      const orch = new DualWriteOrchestrator(flagService(false));
      const o1   = await orch.execute(successStrategy(), 'data', makeDescriptor());
      const o2   = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(o1.operationId).not.toBe(o2.operationId);
    });

    it('includes ISO timestamp', async () => {
      const orch    = new DualWriteOrchestrator(flagService(false));
      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('records duration for each attempt', async () => {
      const orch    = new DualWriteOrchestrator(flagService(true));
      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.primary.durationMs).toBeGreaterThanOrEqual(0);
      expect(outcome.secondary.durationMs).toBeGreaterThanOrEqual(0);
    });
  });

  // ─── Custom flag name ─────────────────────────────────────────────────

  describe('custom flag name', () => {
    it('uses the configured flag name', async () => {
      let checkedFlag = '';
      const flags: IFeatureFlagService = {
        isEnabled:        (name: string) => { checkedFlag = name; return false; },
        isEnabledForUser: () => false,
      } as IFeatureFlagService;

      const orch = new DualWriteOrchestrator(flags, NULL_LOGGER, 'CUSTOM_DUAL_WRITE_FLAG');
      await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(checkedFlag).toBe('CUSTOM_DUAL_WRITE_FLAG');
    });
  });

  // ─── Safety: secondary never runs when flag is OFF ────────────────────

  describe('safety guarantees', () => {
    it('secondary strategy is never invoked when flag is OFF', async () => {
      const orch = new DualWriteOrchestrator(flagService(false));
      let invoked = false;
      const strategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async () => 'ok',
        writeSecondary: async () => { invoked = true; return 'bad'; },
      };

      await orch.execute(strategy, 'data', makeDescriptor());
      expect(invoked).toBe(false);
    });

    it('secondary strategy is never invoked when primary fails', async () => {
      const orch = new DualWriteOrchestrator(flagService(true));
      let invoked = false;
      const strategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async () => { throw new Error('fail'); },
        writeSecondary: async () => { invoked = true; return 'bad'; },
      };

      await orch.execute(strategy, 'data', makeDescriptor());
      expect(invoked).toBe(false);
    });
  });

  // ─── Secondary retry ──────────────────────────────────────────────────

  describe('secondary retry', () => {
    it('retries secondary on failure and succeeds on second attempt', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog, 2);

      let secondaryAttempts = 0;
      const strategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async (input) => `p:${input}`,
        writeSecondary: async (input) => {
          secondaryAttempts++;
          if (secondaryAttempts === 1) throw new Error('transient failure');
          return `s:${input}`;
        },
      };

      const outcome = await orch.execute(strategy, 'data', makeDescriptor());

      expect(outcome.primarySucceeded).toBe(true);
      expect(outcome.secondary.status).toBe('SUCCESS');
      expect(outcome.bothSucceeded).toBe(true);
      expect(secondaryAttempts).toBe(2);

      // Reconciliation log should have a RESOLVED entry.
      expect(reconLog.size).toBe(1);
      expect(reconLog._store[0].status).toBe('RESOLVED');
      expect(reconLog._store[0].retrySucceeded).toBe(true);
    });

    it('logs NEEDS_RECONCILIATION after all retries exhausted', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog, 2);

      const strategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async () => 'primary ok',
        writeSecondary: async () => { throw new Error('permanent failure'); },
      };

      const outcome = await orch.execute(strategy, 'data', makeDescriptor());

      expect(outcome.primarySucceeded).toBe(true);
      expect(outcome.secondary.status).toBe('FAILED');
      expect(outcome.bothSucceeded).toBe(false);

      // Reconciliation entry created.
      expect(reconLog.size).toBe(1);
      expect(reconLog._store[0].status).toBe('NEEDS_RECONCILIATION');
      expect(reconLog._store[0].retryAttempts).toBe(2);
      expect(reconLog._store[0].retrySucceeded).toBe(false);
      expect(reconLog._store[0].secondaryError).toBe('permanent failure');
    });

    it('no reconciliation entry when secondary succeeds first try', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog);

      const outcome = await orch.execute(successStrategy(), 'data', makeDescriptor());

      expect(outcome.bothSucceeded).toBe(true);
      expect(reconLog.size).toBe(0);
    });
  });

  // ─── Reconciliation report ────────────────────────────────────────────

  describe('reconciliation report', () => {
    it('entries are queryable by entity ID', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog, 0);

      const failStrategy: IDualWriteStrategy<string, string> = {
        writePrimary:   async () => 'ok',
        writeSecondary: async () => { throw new Error('fail'); },
      };

      await orch.execute(failStrategy, 'data', makeDescriptor({ entityId: 'entity-A' }));
      await orch.execute(failStrategy, 'data', makeDescriptor({ entityId: 'entity-B' }));

      const entriesA = await reconLog.findByEntityId('entity-A');
      expect(entriesA).toHaveLength(1);
      expect(entriesA[0].entityId).toBe('entity-A');

      const needsRecon = await reconLog.findByStatus('NEEDS_RECONCILIATION');
      expect(needsRecon).toHaveLength(2);
    });

    it('reconciliation entry includes operation details', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog, 0);

      await orch.execute(
        secondaryFailStrategy(), 'data',
        makeDescriptor({ operationName: 'trade.create', entityType: 'trade', entityId: 'trade-123' }),
      );

      const entry = reconLog._store[0];
      expect(entry.operationName).toBe('trade.create');
      expect(entry.entityType).toBe('trade');
      expect(entry.entityId).toBe('trade-123');
      expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });
  });

  // ─── Partial failure does not rollback primary ────────────────────────

  describe('partial failure safety', () => {
    it('primary result is preserved when secondary fails permanently', async () => {
      const reconLog = new InMemoryDualWriteReconciliationLog();
      const orch = new DualWriteOrchestrator(flagService(true), NULL_LOGGER, 'DUAL_WRITE', reconLog, 1);

      const outcome = await orch.execute(secondaryFailStrategy(), 'mydata', makeDescriptor());

      expect(outcome.primarySucceeded).toBe(true);
      expect(outcome.primaryResult).toBe('primary:mydata');
      expect(outcome.secondary.status).toBe('FAILED');
      expect(reconLog.size).toBe(1);
    });
  });
});

// Import for custom flag test.
import { NULL_LOGGER } from '../logging/NullLogger';
