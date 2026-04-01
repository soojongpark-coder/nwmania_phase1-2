import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }         from '../../../shared/domain/exceptions/ApplicationException';
import { ValidationException }       from '../../../shared/domain/exceptions/ApplicationException';
import { ConflictException }         from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                   from '../../../infrastructure/logging/Logger';
import { NULL_LOGGER }               from '../../../infrastructure/logging/NullLogger';

import { DisputeId }                 from '../../../domains/dispute/domain/value-objects/DisputeId.vo';
import { DisputeState }              from '../../../domains/dispute/domain/enums/DisputeState.enum';
import { IDisputeRepository }        from '../../../domains/dispute/domain/repository/IDisputeRepository';

import { TradeId }                   from '../../../domains/trade/domain/value-objects/TradeId.vo';
import { ITradeRepository }          from '../../../domains/trade/domain/repository/ITradeRepository';

import { ResolveDisputeUseCase }     from '../../use-cases/ResolveDisputeUseCase';
import {
  ResolveDisputeRequestDto,
  ResolutionOutcome,
}                                    from '../../dtos/ResolveDisputeRequest.dto';
import { ResolveDisputeResponseDto } from '../../dtos/ResolveDisputeResponse.dto';
import { RequestContext }            from '../../../infrastructure/context/RequestContext';

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_MEMO_LENGTH = 2_000;

// ─── Command DTOs ─────────────────────────────────────────────────────────────

export interface AdminAssignDisputeCommand {
  readonly disputeId:  string;
  readonly reviewerId: string;
}

export interface AdminStartReviewCommand {
  readonly disputeId:  string;
  readonly reviewerId: string;
}

export interface AdminResolveDisputeCommand {
  readonly disputeId:  string;
  readonly resolvedBy: string;
  readonly outcome:    ResolutionOutcome;
  readonly reason:     string;
}

export interface AdminAttachMemoCommand {
  readonly disputeId: string;
  readonly adminId:   string;
  readonly content:   string;
}

// ─── Result DTOs ──────────────────────────────────────────────────────────────

export interface AdminDisputeActionResultDto {
  readonly disputeId: string;
  readonly state:     DisputeState;
  readonly action:    string;
  readonly updatedAt: string;
}

// ─── Service ──────────────────────────────────────────────────────────────────

/**
 * AdminDisputeActionService — admin operations on disputes.
 *
 * All operations go through domain methods on the Dispute aggregate —
 * no domain rules are bypassed. The service loads the aggregate, calls
 * the appropriate domain method, persists, and returns a DTO.
 *
 * ─── Operations ───────────────────────────────────────────────────────────────
 *
 *   assignForReview  — assigns a reviewer (RAISED → UNDER_REVIEW)
 *   startReview      — alias for assignForReview with explicit naming
 *   resolveDispute   — delegates to ResolveDisputeUseCase for full orchestration
 *   attachMemo       — adds a timeline note without changing state
 *
 * ─── What this service does NOT do ────────────────────────────────────────────
 *
 *   - Bypass domain transition rules (all state changes go through aggregate)
 *   - Directly mutate wallet or payment (resolution delegates to use case)
 *   - Render UI (returns DTOs only)
 */
export class AdminDisputeActionService {
  constructor(
    private readonly _disputeRepo:       IDisputeRepository,
    private readonly _resolveUseCase:    ResolveDisputeUseCase,
    private readonly _logger:            ILogger = NULL_LOGGER,
  ) {}

  // ─── Assign for review (RAISED → UNDER_REVIEW) ───────────────────────

  /**
   * Assign a reviewer to a dispute and transition to UNDER_REVIEW.
   *
   * Delegates to Dispute.startReview() which enforces:
   *   - Must be in RAISED state
   *   - reviewerId must not be empty
   */
  async assignForReview(
    cmd: AdminAssignDisputeCommand,
  ): Promise<Result<AdminDisputeActionResultDto>> {
    this._logger.info?.('AdminDisputeAction: assignForReview', { disputeId: cmd.disputeId });

    const dispute = await this._loadDispute(cmd.disputeId);
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', cmd.disputeId));
    }

    try {
      const correlationId = this._getCorrelationId();
      dispute.startReview(cmd.reviewerId, correlationId);
      await this._disputeRepo.save(dispute);
      dispute.pullDomainEvents(); // clear after save

      return Result.ok({
        disputeId: cmd.disputeId,
        state:     dispute.state,
        action:    'ASSIGN_FOR_REVIEW',
        updatedAt: dispute.updatedAt.toISOString(),
      });
    } catch (err) {
      return this._handleDomainError(err);
    }
  }

  // ─── Start review (alias with same semantics) ────────────────────────

  /**
   * Start review — semantically identical to assignForReview.
   * Provided as a separate method for API clarity.
   */
  async startReview(
    cmd: AdminStartReviewCommand,
  ): Promise<Result<AdminDisputeActionResultDto>> {
    return this.assignForReview(cmd);
  }

  // ─── Resolve dispute ──────────────────────────────────────────────────

  /**
   * Resolve a dispute through the ResolveDisputeUseCase.
   *
   * Delegates fully to the use case which:
   *   - Validates dispute is UNDER_REVIEW
   *   - Resolves the Dispute aggregate
   *   - Applies trade impact (COMPLETE/CANCEL/UNCHANGED)
   *   - Persists both aggregates
   *   - Returns settlement intent
   *
   * This method wraps the use case's rich response into the admin action
   * result DTO for consistency.
   */
  async resolveDispute(
    cmd: AdminResolveDisputeCommand,
  ): Promise<Result<ResolveDisputeResponseDto>> {
    this._logger.info?.('AdminDisputeAction: resolveDispute', {
      disputeId: cmd.disputeId,
      outcome:   cmd.outcome,
    });

    const request: ResolveDisputeRequestDto = {
      disputeId:  cmd.disputeId,
      resolvedBy: cmd.resolvedBy,
      outcome:    cmd.outcome,
      reason:     cmd.reason,
    };

    return this._resolveUseCase.execute(request);
  }

  // ─── Attach admin memo ────────────────────────────────────────────────

  /**
   * Attach an admin note to the dispute timeline.
   *
   * Delegates to Dispute.addTimelineNote() which enforces:
   *   - Dispute must not be in a terminal state
   *   - Note must not be empty
   *
   * This does NOT change the dispute's state — it adds an informational
   * entry to the timeline for traceability.
   */
  async attachMemo(
    cmd: AdminAttachMemoCommand,
  ): Promise<Result<AdminDisputeActionResultDto>> {
    this._logger.info?.('AdminDisputeAction: attachMemo', { disputeId: cmd.disputeId });

    // Validate content.
    const trimmed = cmd.content?.trim() ?? '';
    if (trimmed.length === 0) {
      return Result.fail(new ValidationException('Memo content must not be empty'));
    }
    if (trimmed.length > MAX_MEMO_LENGTH) {
      return Result.fail(new ValidationException(
        `Memo content must not exceed ${MAX_MEMO_LENGTH} characters`,
      ));
    }

    const dispute = await this._loadDispute(cmd.disputeId);
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', cmd.disputeId));
    }

    try {
      dispute.addTimelineNote(cmd.adminId, trimmed);
      await this._disputeRepo.save(dispute);

      return Result.ok({
        disputeId: cmd.disputeId,
        state:     dispute.state,
        action:    'MEMO_ATTACHED',
        updatedAt: dispute.updatedAt.toISOString(),
      });
    } catch (err) {
      return this._handleDomainError(err);
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────

  private async _loadDispute(disputeId: string) {
    return this._disputeRepo.findById(DisputeId.from(disputeId));
  }

  private _getCorrelationId(): string {
    try {
      return RequestContext.getCorrelationId();
    } catch {
      return `admin-action-${Date.now()}`;
    }
  }

  private _handleDomainError(err: unknown): Result<AdminDisputeActionResultDto> {
    if (err instanceof Error && 'code' in err) {
      // Domain or application exception — return as failure.
      return Result.fail(err as Error);
    }
    throw err; // Infrastructure error — bubble up.
  }
}
