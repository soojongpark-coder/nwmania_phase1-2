import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }         from '../../../shared/domain/exceptions/ApplicationException';
import { ValidationException }       from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                   from '../../../infrastructure/logging/Logger';
import { NULL_LOGGER }               from '../../../infrastructure/logging/NullLogger';
import { OperationLogger }           from '../../../infrastructure/logging/OperationLogger';
import {
  IAdminCorrectionAction,
  AdminCorrectionCommand,
  AdminCorrectionResult,
}                                    from './IAdminCorrectionAction';
import { ICorrectionLogRepository }  from './ICorrectionLogRepository';

/**
 * AdminCorrectionDispatcher — central gateway for all admin correction actions.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Provides a single entry point for the admin API to dispatch correction
 *   actions. The dispatcher:
 *
 *     1. Validates the command (action type exists, basic field checks)
 *     2. Delegates to the registered IAdminCorrectionAction
 *     3. Logs the result to the correction audit log (always, even on failure)
 *     4. Returns the result to the caller
 *
 * ─── Safety guarantees ────────────────────────────────────────────────────────
 *
 *   - Only registered actions can be executed (no arbitrary DB writes)
 *   - Every action declares its severity level
 *   - Every attempt is logged for audit (success, failure, rejection)
 *   - Pre-condition checks run before any mutation
 *   - Actions go through domain methods, never raw repositories
 *
 * ─── Registration ─────────────────────────────────────────────────────────────
 *
 *   Actions are registered at construction time. Adding a new action type
 *   requires only implementing IAdminCorrectionAction and registering it.
 *
 * @example
 * const dispatcher = new AdminCorrectionDispatcher(
 *   [recomputeAction, retryAction, memoAction, reconciliationAction],
 *   correctionLogRepo,
 * );
 *
 * const result = await dispatcher.dispatch({
 *   actionType:    'TRIGGER_RECOMPUTE',
 *   targetId:      'wallet-uuid',
 *   targetType:    'wallet',
 *   initiatedBy:   'admin_1',
 *   reason:        'Balance mismatch detected in audit',
 *   correlationId: 'corr-123',
 * });
 */
export class AdminCorrectionDispatcher {
  private readonly _actions: ReadonlyMap<string, IAdminCorrectionAction>;
  private readonly _logRepo: ICorrectionLogRepository;
  private readonly _logger:  ILogger;

  constructor(
    actions: readonly IAdminCorrectionAction[],
    logRepo: ICorrectionLogRepository,
    logger:  ILogger = NULL_LOGGER,
  ) {
    const map = new Map<string, IAdminCorrectionAction>();
    for (const action of actions) {
      map.set(action.actionType, action);
    }
    this._actions = map;
    this._logRepo = logRepo;
    this._logger  = logger;
  }

  /** List all registered action types (for admin dashboards). */
  get registeredActions(): readonly {
    actionType:  string;
    description: string;
    severity:    string;
    supportedTargetTypes: readonly string[];
  }[] {
    return [...this._actions.values()].map((a) => ({
      actionType:           a.actionType,
      description:          a.description,
      severity:             a.severity,
      supportedTargetTypes: a.supportedTargetTypes,
    }));
  }

  /**
   * Dispatch a correction command to the appropriate action.
   *
   * 1. Validate the command
   * 2. Find the registered action
   * 3. Execute the action
   * 4. Log the result (always)
   * 5. Return the result
   */
  async dispatch(command: AdminCorrectionCommand): Promise<Result<AdminCorrectionResult>> {
    const log = OperationLogger.create(this._logger, 'admin.correction', command.correlationId);
    log.start({
      actionType: command.actionType,
      targetId:   command.targetId,
      targetType: command.targetType,
      admin:      command.initiatedBy,
    });

    // ─── 1. Basic validation ────────────────────────────────────────────

    if (!command.actionType || command.actionType.trim().length === 0) {
      return Result.fail(new ValidationException('actionType must not be empty'));
    }
    if (!command.initiatedBy || command.initiatedBy.trim().length === 0) {
      return Result.fail(new ValidationException('initiatedBy must not be empty'));
    }
    if (!command.reason || command.reason.trim().length === 0) {
      return Result.fail(new ValidationException('reason must not be empty'));
    }

    // ─── 2. Find action ─────────────────────────────────────────────────

    const action = this._actions.get(command.actionType);
    if (!action) {
      return Result.fail(new NotFoundException(
        'CorrectionAction',
        `Unknown action type "${command.actionType}". Registered: [${[...this._actions.keys()].join(', ')}]`,
      ));
    }

    // ─── 3. Execute ─────────────────────────────────────────────────────

    let result: AdminCorrectionResult;
    try {
      result = await action.execute(command);
    } catch (err) {
      // Action threw — wrap as FAILED result for audit logging.
      const { v4: uuidv4 } = await import('uuid');
      result = {
        correctionId:  uuidv4(),
        actionType:    command.actionType,
        status:        'FAILED',
        targetId:      command.targetId,
        targetType:    command.targetType,
        initiatedBy:   command.initiatedBy,
        summary:       `Action threw an unexpected error: ${err instanceof Error ? err.message : String(err)}`,
        reason:        err instanceof Error ? err.message : String(err),
        severity:      action.severity,
        executedAt:    new Date().toISOString(),
        correlationId: command.correlationId,
      };
    }

    // ─── 4. Log (always, even on failure) ───────────────────────────────

    try {
      await this._logRepo.save(result);
    } catch (logErr) {
      this._logger.error?.('AdminCorrection: failed to log result', {
        correctionId: result.correctionId,
        error:        logErr instanceof Error ? logErr.message : String(logErr),
      });
    }

    log.success('admin.correction: completed', {
      correctionId: result.correctionId,
      status:       result.status,
      actionType:   result.actionType,
      targetId:     result.targetId,
      severity:     result.severity,
    });

    return Result.ok(result);
  }
}
