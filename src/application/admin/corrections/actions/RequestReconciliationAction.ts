import { v4 as uuidv4 } from 'uuid';
import {
  IAdminCorrectionAction,
  AdminCorrectionCommand,
  AdminCorrectionResult,
}                       from '../IAdminCorrectionAction';

/**
 * RequestReconciliationAction — initiates a manual reconciliation
 * workflow for a target entity.
 *
 * This is the highest-severity correction action. It signals that
 * automated systems could not resolve an inconsistency and human
 * intervention is needed.
 *
 * Use cases:
 *   - Wallet balance mismatch detected by audit
 *   - Payment gateway disagreement with internal state
 *   - Trade stuck in an unexpected state
 *   - Cross-domain data inconsistency
 *
 * The action records the request as QUEUED. In Phase 3+, this would
 * create a reconciliation ticket in an ops workflow system.
 */
export class RequestReconciliationAction implements IAdminCorrectionAction {
  readonly actionType           = 'REQUEST_RECONCILIATION';
  readonly description          = 'Request manual reconciliation workflow for a target entity';
  readonly severity             = 'HIGH' as const;
  readonly supportedTargetTypes = ['trade', 'wallet', 'payment'] as const;

  async canExecute(command: AdminCorrectionCommand): Promise<{ allowed: boolean; reason?: string }> {
    if (!this.supportedTargetTypes.includes(command.targetType as any)) {
      return { allowed: false, reason: `Target type "${command.targetType}" is not supported for reconciliation.` };
    }
    if (!command.targetId || command.targetId.trim().length === 0) {
      return { allowed: false, reason: 'targetId must not be empty.' };
    }
    if (!command.reason || command.reason.trim().length === 0) {
      return { allowed: false, reason: 'Reason is required for reconciliation requests.' };
    }
    if (command.reason.trim().length < 10) {
      return { allowed: false, reason: 'Reconciliation reason must be at least 10 characters for adequate documentation.' };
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
        summary:       `Reconciliation rejected: ${check.reason}`,
        reason:        check.reason,
        severity:      this.severity,
        executedAt:    new Date().toISOString(),
        correlationId: command.correlationId,
      };
    }

    // In Phase 3+, this would create an ops ticket.
    return {
      correctionId:  uuidv4(),
      actionType:    this.actionType,
      status:        'QUEUED',
      targetId:      command.targetId,
      targetType:    command.targetType,
      initiatedBy:   command.initiatedBy,
      summary:       `Manual reconciliation requested for ${command.targetType} "${command.targetId}".`,
      reason:        command.reason.trim(),
      severity:      this.severity,
      executedAt:    new Date().toISOString(),
      correlationId: command.correlationId,
    };
  }
}
