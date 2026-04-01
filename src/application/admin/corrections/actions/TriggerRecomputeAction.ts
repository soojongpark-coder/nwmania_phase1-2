import { v4 as uuidv4 } from 'uuid';
import {
  IAdminCorrectionAction,
  AdminCorrectionCommand,
  AdminCorrectionResult,
}                       from '../IAdminCorrectionAction';

/**
 * TriggerRecomputeAction — requests a recomputation of derived data
 * for a target entity (e.g. wallet balance reconciliation, risk score
 * recalculation, trade state audit).
 *
 * This action does NOT perform the recomputation itself — it records
 * the request and returns QUEUED so the appropriate background service
 * can pick it up. This prevents long-running computations from blocking
 * the admin API.
 *
 * Phase 3: integrate with a job queue (e.g. BullMQ) for async processing.
 * For now, the action returns QUEUED immediately.
 */
export class TriggerRecomputeAction implements IAdminCorrectionAction {
  readonly actionType           = 'TRIGGER_RECOMPUTE';
  readonly description          = 'Request recomputation of derived data for a target entity';
  readonly severity             = 'MEDIUM' as const;
  readonly supportedTargetTypes = ['wallet', 'trade', 'risk_score'] as const;

  async canExecute(command: AdminCorrectionCommand): Promise<{ allowed: boolean; reason?: string }> {
    if (!this.supportedTargetTypes.includes(command.targetType as any)) {
      return { allowed: false, reason: `Target type "${command.targetType}" is not supported for recompute.` };
    }
    if (!command.targetId || command.targetId.trim().length === 0) {
      return { allowed: false, reason: 'targetId must not be empty.' };
    }
    if (!command.reason || command.reason.trim().length === 0) {
      return { allowed: false, reason: 'Reason is required for recompute requests.' };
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
        summary:       `Recompute rejected: ${check.reason}`,
        reason:        check.reason,
        severity:      this.severity,
        executedAt:    new Date().toISOString(),
        correlationId: command.correlationId,
      };
    }

    // In Phase 3, this would enqueue a recompute job.
    // For now, record as QUEUED.
    return {
      correctionId:  uuidv4(),
      actionType:    this.actionType,
      status:        'QUEUED',
      targetId:      command.targetId,
      targetType:    command.targetType,
      initiatedBy:   command.initiatedBy,
      summary:       `Recompute requested for ${command.targetType} "${command.targetId}".`,
      reason:        command.reason,
      severity:      this.severity,
      executedAt:    new Date().toISOString(),
      correlationId: command.correlationId,
    };
  }
}
