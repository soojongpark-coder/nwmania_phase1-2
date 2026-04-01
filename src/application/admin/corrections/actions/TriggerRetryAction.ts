import { v4 as uuidv4 } from 'uuid';
import {
  IAdminCorrectionAction,
  AdminCorrectionCommand,
  AdminCorrectionResult,
}                       from '../IAdminCorrectionAction';

/**
 * TriggerRetryAction — requests a retry of a failed operation
 * (e.g. payment retry, notification resend, trade state recovery).
 *
 * Like TriggerRecomputeAction, this records the retry request as
 * QUEUED for async processing. The actual retry is performed by
 * the appropriate application service, not by this action.
 *
 * Pre-conditions:
 *   - Target must be in a retryable state (caller checks via params)
 *   - Reason is required
 */
export class TriggerRetryAction implements IAdminCorrectionAction {
  readonly actionType           = 'TRIGGER_RETRY';
  readonly description          = 'Request retry of a failed operation';
  readonly severity             = 'MEDIUM' as const;
  readonly supportedTargetTypes = ['payment', 'trade', 'notification'] as const;

  async canExecute(command: AdminCorrectionCommand): Promise<{ allowed: boolean; reason?: string }> {
    if (!this.supportedTargetTypes.includes(command.targetType as any)) {
      return { allowed: false, reason: `Target type "${command.targetType}" is not supported for retry.` };
    }
    if (!command.targetId || command.targetId.trim().length === 0) {
      return { allowed: false, reason: 'targetId must not be empty.' };
    }
    if (!command.reason || command.reason.trim().length === 0) {
      return { allowed: false, reason: 'Reason is required for retry requests.' };
    }
    return { allowed: true };
  }

  async execute(command: AdminCorrectionCommand): Promise<AdminCorrectionResult> {
    const check = await this.canExecute(command);
    if (!check.allowed) {
      return {
        correctionId:  uuidv4(),
        actionType:    this.actionType,
        status:        'REJECTED',
        targetId:      command.targetId,
        targetType:    command.targetType,
        initiatedBy:   command.initiatedBy,
        summary:       `Retry rejected: ${check.reason}`,
        reason:        check.reason,
        severity:      this.severity,
        executedAt:    new Date().toISOString(),
        correlationId: command.correlationId,
      };
    }

    return {
      correctionId:  uuidv4(),
      actionType:    this.actionType,
      status:        'QUEUED',
      targetId:      command.targetId,
      targetType:    command.targetType,
      initiatedBy:   command.initiatedBy,
      summary:       `Retry requested for ${command.targetType} "${command.targetId}".`,
      reason:        command.reason,
      severity:      this.severity,
      executedAt:    new Date().toISOString(),
      correlationId: command.correlationId,
    };
  }
}
