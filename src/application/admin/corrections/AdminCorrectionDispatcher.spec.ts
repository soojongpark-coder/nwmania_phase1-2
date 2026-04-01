import { AdminCorrectionDispatcher }      from './AdminCorrectionDispatcher';
import { InMemoryCorrectionLogRepository } from './InMemoryCorrectionLogRepository';
import { AdminCorrectionCommand }         from './IAdminCorrectionAction';
import { TriggerRecomputeAction }         from './actions/TriggerRecomputeAction';
import { TriggerRetryAction }             from './actions/TriggerRetryAction';
import { AddCorrectionMemoAction }        from './actions/AddCorrectionMemoAction';
import { RequestReconciliationAction }    from './actions/RequestReconciliationAction';

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeCommand(overrides: Partial<AdminCorrectionCommand> = {}): AdminCorrectionCommand {
  return {
    actionType:    'TRIGGER_RECOMPUTE',
    targetId:      'wallet-001',
    targetType:    'wallet',
    initiatedBy:   'admin_1',
    reason:        'Balance mismatch detected in audit',
    correlationId: 'corr-001',
    ...overrides,
  };
}

// ─── Setup ──────────────────────────────────────────────────────────────────

let logRepo:    InMemoryCorrectionLogRepository;
let dispatcher: AdminCorrectionDispatcher;

beforeEach(() => {
  logRepo = new InMemoryCorrectionLogRepository();
  dispatcher = new AdminCorrectionDispatcher(
    [
      new TriggerRecomputeAction(),
      new TriggerRetryAction(),
      new AddCorrectionMemoAction(),
      new RequestReconciliationAction(),
    ],
    logRepo,
  );
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AdminCorrectionDispatcher', () => {
  // ─── Registration ─────────────────────────────────────────────────────

  describe('registeredActions', () => {
    it('lists all registered actions', () => {
      const actions = dispatcher.registeredActions;
      expect(actions).toHaveLength(4);
      const types = actions.map((a) => a.actionType);
      expect(types).toContain('TRIGGER_RECOMPUTE');
      expect(types).toContain('TRIGGER_RETRY');
      expect(types).toContain('ADD_CORRECTION_MEMO');
      expect(types).toContain('REQUEST_RECONCILIATION');
    });

    it('each action has severity and description', () => {
      for (const action of dispatcher.registeredActions) {
        expect(action.severity).toBeTruthy();
        expect(action.description).toBeTruthy();
      }
    });
  });

  // ─── TRIGGER_RECOMPUTE ────────────────────────────────────────────────

  describe('TRIGGER_RECOMPUTE', () => {
    it('queues a recompute request', async () => {
      const result = await dispatcher.dispatch(makeCommand());

      expect(result.isSuccess).toBe(true);
      expect(result.value.status).toBe('QUEUED');
      expect(result.value.actionType).toBe('TRIGGER_RECOMPUTE');
      expect(result.value.targetId).toBe('wallet-001');
    });

    it('rejects unsupported target type', async () => {
      const result = await dispatcher.dispatch(makeCommand({ targetType: 'listing' }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.status).toBe('REJECTED');
    });
  });

  // ─── TRIGGER_RETRY ────────────────────────────────────────────────────

  describe('TRIGGER_RETRY', () => {
    it('queues a retry request', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'TRIGGER_RETRY',
        targetType: 'payment',
        targetId:   'pay-001',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.status).toBe('QUEUED');
      expect(result.value.actionType).toBe('TRIGGER_RETRY');
    });
  });

  // ─── ADD_CORRECTION_MEMO ──────────────────────────────────────────────

  describe('ADD_CORRECTION_MEMO', () => {
    it('completes immediately', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'ADD_CORRECTION_MEMO',
        targetType: 'trade',
        reason:     'Admin observation: unusual pattern.',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.status).toBe('COMPLETED');
      expect(result.value.severity).toBe('LOW');
    });

    it('rejects empty reason', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'ADD_CORRECTION_MEMO',
        reason:     '',
      }));

      // Dispatcher-level validation catches empty reason.
      expect(result.isFailure).toBe(true);
    });
  });

  // ─── REQUEST_RECONCILIATION ───────────────────────────────────────────

  describe('REQUEST_RECONCILIATION', () => {
    it('queues a reconciliation request', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'REQUEST_RECONCILIATION',
        targetType: 'wallet',
        reason:     'Audit found reserved balance mismatch of 10,000 KRW.',
      }));

      expect(result.isSuccess).toBe(true);
      expect(result.value.status).toBe('QUEUED');
      expect(result.value.severity).toBe('HIGH');
    });

    it('rejects short reason (< 10 chars)', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'REQUEST_RECONCILIATION',
        targetType: 'wallet',
        reason:     'short',
      }));

      expect(result.value.status).toBe('REJECTED');
    });

    it('rejects unsupported target type', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'REQUEST_RECONCILIATION',
        targetType: 'listing',
        reason:     'Listing reconciliation needed for some reason.',
      }));

      expect(result.value.status).toBe('REJECTED');
    });
  });

  // ─── Unknown action type ──────────────────────────────────────────────

  describe('unknown action type', () => {
    it('returns NOT_FOUND', async () => {
      const result = await dispatcher.dispatch(makeCommand({
        actionType: 'DOES_NOT_EXIST',
      }));

      expect(result.isFailure).toBe(true);
      expect((result.error as any).code).toBe('NOT_FOUND');
    });
  });

  // ─── Validation ───────────────────────────────────────────────────────

  describe('input validation', () => {
    it('rejects empty actionType', async () => {
      const result = await dispatcher.dispatch(makeCommand({ actionType: '' }));
      expect(result.isFailure).toBe(true);
    });

    it('rejects empty initiatedBy', async () => {
      const result = await dispatcher.dispatch(makeCommand({ initiatedBy: '' }));
      expect(result.isFailure).toBe(true);
    });

    it('rejects empty reason', async () => {
      const result = await dispatcher.dispatch(makeCommand({ reason: '' }));
      expect(result.isFailure).toBe(true);
    });
  });

  // ─── Audit logging ────────────────────────────────────────────────────

  describe('audit logging', () => {
    it('logs every successful dispatch', async () => {
      await dispatcher.dispatch(makeCommand());
      expect(logRepo.size).toBe(1);
    });

    it('logs rejected actions too', async () => {
      await dispatcher.dispatch(makeCommand({
        actionType: 'TRIGGER_RECOMPUTE',
        targetType: 'listing', // unsupported → REJECTED
      }));
      expect(logRepo.size).toBe(1);
      expect(logRepo._store[0].status).toBe('REJECTED');
    });

    it('log entry contains all audit fields', async () => {
      await dispatcher.dispatch(makeCommand());
      const log = logRepo._store[0];

      expect(log.correctionId).toBeTruthy();
      expect(log.actionType).toBe('TRIGGER_RECOMPUTE');
      expect(log.targetId).toBe('wallet-001');
      expect(log.initiatedBy).toBe('admin_1');
      expect(log.correlationId).toBe('corr-001');
      expect(log.executedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('logs are retrievable by target ID', async () => {
      await dispatcher.dispatch(makeCommand({ targetId: 'wallet-001' }));
      await dispatcher.dispatch(makeCommand({ targetId: 'wallet-001', actionType: 'ADD_CORRECTION_MEMO', targetType: 'wallet' }));

      const logs = await logRepo.findByTargetId('wallet-001');
      expect(logs).toHaveLength(2);
    });

    it('logs are retrievable by admin ID', async () => {
      await dispatcher.dispatch(makeCommand({ initiatedBy: 'admin_2' }));

      const logs = await logRepo.findByAdminId('admin_2');
      expect(logs).toHaveLength(1);
      expect(logs[0].initiatedBy).toBe('admin_2');
    });
  });

  // ─── No dangerous shortcuts ───────────────────────────────────────────

  describe('safety', () => {
    it('cannot dispatch unregistered action types', async () => {
      const result = await dispatcher.dispatch(makeCommand({ actionType: 'DROP_DATABASE' }));
      expect(result.isFailure).toBe(true);
    });

    it('all registered actions have declared severity', () => {
      for (const action of dispatcher.registeredActions) {
        expect(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).toContain(action.severity);
      }
    });
  });
});
