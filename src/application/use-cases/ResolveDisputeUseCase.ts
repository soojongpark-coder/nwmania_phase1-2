import { v4 as uuidv4 }            from 'uuid';
import { Result }                  from '../../shared/domain/result/Result';
import { IDomainEvent }            from '../../shared/domain/base/DomainEvent';
import { NotFoundException }       from '../../shared/domain/exceptions/ApplicationException';
import { ConflictException }       from '../../shared/domain/exceptions/ApplicationException';
import { ForbiddenException }      from '../../shared/domain/exceptions/ApplicationException';
import { RequestContext }          from '../../infrastructure/context/RequestContext';
import { ILogger }                 from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }             from '../../infrastructure/logging/NullLogger';
import { OperationLogger }         from '../../infrastructure/logging/OperationLogger';
import { IEventBus }               from '../../shared/domain/events/IEventHandler';

import { DisputeId }               from '../../domains/dispute/domain/value-objects/DisputeId.vo';
import { DisputeState }            from '../../domains/dispute/domain/enums/DisputeState.enum';
import { IDisputeRepository }      from '../../domains/dispute/domain/repository/IDisputeRepository';

import { TradeId }                 from '../../domains/trade/domain/value-objects/TradeId.vo';
import { TradeState }              from '../../domains/trade/domain/enums/TradeState.enum';
import { ITradeRepository }        from '../../domains/trade/domain/repository/ITradeRepository';

import { UserRole }                from '../../infrastructure/auth/UserRole.enum';
import {
  FinancialOutcome,
  DisputeResolutionAuditEntry,
}                                  from '../dtos/DisputeFinancialOutcome';
import { IDisputeResolutionAuditRepository } from '../dispute/IDisputeResolutionAuditRepository';

import {
  ResolveDisputeRequestDto,
  ResolutionOutcome,
}                                  from '../dtos/ResolveDisputeRequest.dto';
import {
  ResolveDisputeResponseDto,
  TradeImpact,
  SettlementIntent,
}                                  from '../dtos/ResolveDisputeResponse.dto';

/**
 * ResolveDisputeUseCase — resolves a dispute and applies the appropriate
 * trade-level impact.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   1. Load dispute, verify it is UNDER_REVIEW.
 *   2. Load the referenced trade, verify it is DISPUTED.
 *   3. Resolve the Dispute aggregate (→ RESOLVED_BUYER or RESOLVED_SELLER).
 *   4. Apply trade impact based on outcome:
 *        BUYER_FAVOR            → dispute RESOLVED_BUYER  + trade CANCELLED
 *        SELLER_FAVOR           → dispute RESOLVED_SELLER + trade COMPLETED
 *        CANCEL_TRADE           → dispute RESOLVED_BUYER  + trade CANCELLED
 *        MANUAL_REVIEW_COMPLETE → dispute RESOLVED_BUYER  + trade UNCHANGED
 *   5. Persist both aggregates.
 *   6. Return response DTO with settlement intent.
 *
 * ─── Settlement intent ───────────────────────────────────────────────────────
 *
 *   The use case records the intended settlement action but does NOT execute
 *   wallet/payment mutations. This is the extension point for Phase 3+
 *   settlement orchestration:
 *
 *     BUYER_FAVOR            → REFUND_BUYER
 *     SELLER_FAVOR           → RELEASE_TO_SELLER
 *     CANCEL_TRADE           → REFUND_BUYER
 *     MANUAL_REVIEW_COMPLETE → PENDING_MANUAL
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Wallet mutations (refunds, releases)
 *   - Payment gateway calls
 *   - Notification dispatch
 *   - Direct field manipulation of Trade or Dispute internals
 */
/** Roles authorized to resolve disputes. */
const RESOLUTION_AUTHORIZED_ROLES: ReadonlySet<string> = new Set([
  UserRole.ADMIN,
  UserRole.FRAUD_REVIEWER,
  UserRole.CS_OPERATOR,
]);

export class ResolveDisputeUseCase {
  constructor(
    private readonly _disputeRepo:  IDisputeRepository,
    private readonly _tradeRepo:    ITradeRepository,
    private readonly _auditRepo?:   IDisputeResolutionAuditRepository,
    private readonly _eventBus?:    IEventBus,
    private readonly _logger:       ILogger = NULL_LOGGER,
  ) {}

  async execute(
    request: ResolveDisputeRequestDto,
  ): Promise<Result<ResolveDisputeResponseDto>> {
    const correlationId = RequestContext.getCorrelationId();
    let log = OperationLogger.create(this._logger, 'dispute.resolve', correlationId)
      .withDisputeId(request.disputeId);
    log.start({ outcome: request.outcome });

    // ─── 0. Role authorization ──────────────────────────────────────────
    // Verify the resolver has an authorized role. If resolverRole is not
    // provided (backward compat), skip role check — the HTTP layer's
    // roleGuard already enforces this for API requests.

    if (request.resolverRole && !RESOLUTION_AUTHORIZED_ROLES.has(request.resolverRole)) {
      const auditEntry = this._buildAuditEntry(request, '', correlationId, 'REJECTED',
        `Role "${request.resolverRole}" is not authorized to resolve disputes.`);
      await this._auditRepo?.save(auditEntry);

      return Result.fail(new ForbiddenException(
        `Role "${request.resolverRole}" is not authorized to resolve disputes. ` +
        `Required: [${[...RESOLUTION_AUTHORIZED_ROLES].join(', ')}].`,
      ));
    }

    // ─── 1. Load dispute ────────────────────────────────────────────────

    const dispute = await this._disputeRepo.findById(
      DisputeId.from(request.disputeId),
    );
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', request.disputeId));
    }

    // ─── 1b. Idempotency: already resolved → replay ─────────────────────

    if (dispute.state === DisputeState.RESOLVED_BUYER ||
        dispute.state === DisputeState.RESOLVED_SELLER) {
      log.success('dispute.resolve: already resolved (idempotent replay)', {
        disputeState: dispute.state,
      });
      return Result.ok({
        dispute: {
          disputeId:  dispute.id.value,
          tradeId:    dispute.tradeId,
          state:      dispute.state,
          outcome:    request.outcome,
          resolvedBy: dispute.resolution?.resolvedBy ?? request.resolvedBy,
          reason:     dispute.resolution?.reason ?? request.reason,
          resolvedAt: dispute.resolution?.resolvedAt.toISOString() ?? new Date().toISOString(),
        },
        tradeImpact: { status: 'UNCHANGED' as const, tradeState: TradeState.DISPUTED },
        settlementIntent: 'PENDING_MANUAL' as SettlementIntent,
        pendingEvents: [],
      });
    }

    // ─── 2. Validate dispute state ──────────────────────────────────────

    if (dispute.state !== DisputeState.UNDER_REVIEW) {
      return Result.fail(new ConflictException(
        'Dispute',
        `Dispute "${request.disputeId}" is in state ${dispute.state} — ` +
        `only UNDER_REVIEW disputes can be resolved.`,
      ));
    }

    // ─── 3. Load trade ──────────────────────────────────────────────────

    const trade = await this._tradeRepo.findById(
      TradeId.from(dispute.tradeId),
    );
    if (!trade) {
      return Result.fail(new NotFoundException('Trade', dispute.tradeId));
    }

    log = log.withTradeId(trade.id.value);

    // ─── 4. Resolve dispute aggregate ───────────────────────────────────

    const { disputeAction, tradeImpact, settlementIntent } =
      this._determineActions(request.outcome, request.reason, trade.state);

    if (disputeAction === 'RESOLVE_FOR_BUYER') {
      dispute.resolveForBuyer(request.resolvedBy, request.reason, correlationId);
    } else {
      dispute.resolveForSeller(request.resolvedBy, request.reason, correlationId);
    }

    // ─── 5. Apply trade impact ──────────────────────────────────────────

    let finalTradeImpact: TradeImpact;

    if (tradeImpact === 'COMPLETE' && trade.state === TradeState.DISPUTED) {
      trade.confirmDelivery(correlationId);
      finalTradeImpact = {
        status:     'COMPLETED',
        tradeState: TradeState.COMPLETED,
      };
    } else if (tradeImpact === 'CANCEL' && trade.state === TradeState.DISPUTED) {
      trade.cancel(request.reason, correlationId);
      finalTradeImpact = {
        status:       'CANCELLED',
        tradeState:   TradeState.CANCELLED,
        cancelReason: request.reason,
      };
    } else {
      finalTradeImpact = {
        status:     'UNCHANGED',
        tradeState: trade.state,
      };
    }

    // ─── 6. Persist both ────────────────────────────────────────────────

    await this._disputeRepo.save(dispute);
    await this._tradeRepo.save(trade);

    // ─── 7. Collect events ──────────────────────────────────────────────

    const pendingEvents: IDomainEvent[] = [
      ...dispute.pullDomainEvents(),
      ...trade.pullDomainEvents(),
    ];

    // ─── 8. Build response ──────────────────────────────────────────────

    const dto: ResolveDisputeResponseDto = {
      dispute: {
        disputeId:  dispute.id.value,
        tradeId:    dispute.tradeId,
        state:      dispute.state,
        outcome:    request.outcome,
        resolvedBy: request.resolvedBy,
        reason:     request.reason,
        resolvedAt: dispute.resolution!.resolvedAt.toISOString(),
      },
      tradeImpact: finalTradeImpact,
      settlementIntent,
      pendingEvents,
    };

    // ─── 8b. Audit log entry ──────────────────────────────────────────────

    const auditEntry = this._buildAuditEntry(
      request, dispute.tradeId, correlationId, 'ACCEPTED',
    );
    await this._auditRepo?.save(auditEntry);

    log.success('dispute.resolve: completed', {
      disputeState:     dto.dispute.state,
      tradeImpact:      finalTradeImpact.status,
      settlementIntent,
      financialOutcome: request.financialOutcome,
      auditId:          auditEntry.auditId,
    });

    // ─── 9. Fire events (non-blocking) ──────────────────────────────────

    if (this._eventBus && pendingEvents.length > 0) {
      this._eventBus.publishAll(pendingEvents).catch((err: unknown) => {
        log.error('dispute.resolve: event bus dispatch failed', {
          error:      err instanceof Error ? err.message : String(err),
          eventCount: pendingEvents.length,
        });
      });
    }

    return Result.ok(dto);
  }

  // ─── Private ────────────────────────────────────────────────────────────

  private _buildAuditEntry(
    request:        ResolveDisputeRequestDto,
    tradeId:        string,
    correlationId:  string,
    status:         'ACCEPTED' | 'REJECTED',
    rejectionReason?: string,
  ): DisputeResolutionAuditEntry {
    return {
      auditId:             uuidv4(),
      disputeId:           request.disputeId,
      tradeId,
      resolvedBy:          request.resolvedBy,
      resolverRole:        request.resolverRole ?? 'unknown',
      outcome:             request.outcome,
      financialOutcome:    request.financialOutcome ?? FinancialOutcome.NO_FINANCIAL_ACTION,
      partialRefundAmount: request.partialRefundAmount ?? null,
      reason:              request.reason,
      status,
      rejectionReason,
      resolvedAt:          new Date().toISOString(),
      correlationId,
    };
  }

  /**
   * Map a ResolutionOutcome to the concrete dispute action, trade impact,
   * and settlement intent.
   *
   * This is the single point where outcome → actions mapping is defined.
   * Adding new outcomes (PARTIAL_REFUND, ESCALATED, etc.) only requires
   * a new case here and the corresponding SettlementIntent.
   */
  private _determineActions(
    outcome: ResolutionOutcome,
    _reason: string,
    _tradeState: TradeState,
  ): {
    disputeAction:    'RESOLVE_FOR_BUYER' | 'RESOLVE_FOR_SELLER';
    tradeImpact:      'COMPLETE' | 'CANCEL' | 'NONE';
    settlementIntent: SettlementIntent;
  } {
    switch (outcome) {
      case ResolutionOutcome.BUYER_FAVOR:
        return {
          disputeAction:    'RESOLVE_FOR_BUYER',
          tradeImpact:      'CANCEL',
          settlementIntent: 'REFUND_BUYER',
        };

      case ResolutionOutcome.SELLER_FAVOR:
        return {
          disputeAction:    'RESOLVE_FOR_SELLER',
          tradeImpact:      'COMPLETE',
          settlementIntent: 'RELEASE_TO_SELLER',
        };

      case ResolutionOutcome.CANCEL_TRADE:
        return {
          disputeAction:    'RESOLVE_FOR_BUYER',
          tradeImpact:      'CANCEL',
          settlementIntent: 'REFUND_BUYER',
        };

      case ResolutionOutcome.MANUAL_REVIEW_COMPLETE:
        return {
          disputeAction:    'RESOLVE_FOR_BUYER',
          tradeImpact:      'NONE',
          settlementIntent: 'PENDING_MANUAL',
        };
    }
  }
}
