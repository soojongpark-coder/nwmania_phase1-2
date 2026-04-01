import { v4 as uuidv4 } from 'uuid';
import {
  IAdminCorrectionAction,
  AdminCorrectionCommand,
  AdminCorrectionResult,
}                       from '../IAdminCorrectionAction';

const MAX_MEMO_LENGTH = 2_000;

/**
 * AddCorrectionMemoAction — attaches an admin correction note to any
 * target entity.
 *
 * This is the lowest-severity action: it records an operator observation
 * or explanation without mutating any domain state. Useful for:
 *   - Documenting why a manual correction was applied
 *   - Annotating suspicious but not actionable findings
 *   - Recording operator decisions during incident response
 *
 * The memo content is stored in the correction log via the dispatcher.
 * The target entity is NOT modified.
 */
export class AddCorrectionMemoAction implements IAdminCorrectionAction {
  readonly actionType           = 'ADD_CORRECTION_MEMO';
  readonly description          = 'Attach an admin correction memo to a target entity';
  readonly severity             = 'LOW' as const;
  readonly supportedTargetTypes = ['trade', 'wallet', 'payment', 'dispute', 'listing', 'account_listing'] as const;

  async canExecute(command: AdminCorrectionCommand): Promise<{ allowed: boolean; reason?: string }> {
    if (!command.targetId || command.targetId.trim().length === 0) {
      return { allowed: false, reason: 'targetId must not be empty.' };
    }
    if (!command.reason || command.reason.trim().length === 0) {
      return { allowed: false, reason: 'Memo content (reason) must not be empty.' };
    }
    if (command.reason.trim().length > MAX_MEMO_LENGTH) {
      return { allowed: false, reason: `Memo content must not exceed ${MAX_MEMO_LENGTH} characters.` };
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
        summary:       `Memo rejected: ${check.reason}`,
        reason:        check.reason,
        severity:      this.severity,
        executedAt:    new Date().toISOString(),
        correlationId: command.correlationId,
      };
    }

    // Memo is recorded in the correction log by the dispatcher — no
    // domain mutation happens here.
    return {
      correctionId:  uuidv4(),
      actionType:    this.actionType,
      status:        'COMPLETED',
      targetId:      command.targetId,
      targetType:    command.targetType,
      initiatedBy:   command.initiatedBy,
      summary:       `Correction memo attached to ${command.targetType} "${command.targetId}".`,
      reason:        command.reason.trim(),
      severity:      this.severity,
      executedAt:    new Date().toISOString(),
      correlationId: command.correlationId,
    };
  }
}
