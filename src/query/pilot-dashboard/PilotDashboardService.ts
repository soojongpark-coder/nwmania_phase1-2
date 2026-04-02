import { ILogger }                      from '../../infrastructure/logging/Logger';
import { NULL_LOGGER }                  from '../../infrastructure/logging/NullLogger';

import { ITradeRepository }             from '../../domains/trade/domain/repository/ITradeRepository';
import { TradeState }                   from '../../domains/trade/domain/enums/TradeState.enum';

import { IPaymentRequestRepository }    from '../../domains/payment/domain/repository/IPaymentRequestRepository';
import { PaymentStatus }                from '../../domains/payment/domain/enums/PaymentStatus.enum';

import { IWalletRepository }            from '../../domains/wallet/domain/repository/IWalletRepository';
import { IWalletReservationRepository } from '../../domains/wallet/domain/repository/IWalletReservationRepository';
import { WalletInvariantValidator }     from '../../domains/wallet/domain/services/WalletInvariantValidator';

import { IDisputeRepository }           from '../../domains/dispute/domain/repository/IDisputeRepository';
import { DisputeState }                 from '../../domains/dispute/domain/enums/DisputeState.enum';

import {
  IDualWriteReconciliationLog,
}                                       from '../../infrastructure/dual-write/DualWriteReconciliation';

import { IAuditEventStore }             from '../../infrastructure/audit/IAuditEventStore';
import { ICorrectionLogRepository }     from '../../application/admin/corrections/ICorrectionLogRepository';

import {
  PilotDashboardReadModel,
  TradesByStateBlock,
  PaymentFailuresBlock,
  ReconciliationBlock,
  DanglingReservationsBlock,
  DisputeCountsBlock,
  WalletViolationsBlock,
  AuthorizationFailuresBlock,
  AdminActionsBlock,
}                                       from './PilotDashboardReadModel';

/**
 * PilotDashboardService — assembles the full dashboard read model
 * from multiple repositories in a single call.
 *
 * All reads. No mutations. Suitable for polling every 30–60 seconds.
 */
export class PilotDashboardService {
  private readonly _walletValidator = new WalletInvariantValidator();

  constructor(
    private readonly _tradeRepo:       ITradeRepository,
    private readonly _paymentRepo:     IPaymentRequestRepository,
    private readonly _walletRepo:      IWalletRepository,
    private readonly _reservationRepo: IWalletReservationRepository,
    private readonly _disputeRepo:     IDisputeRepository,
    private readonly _reconLog?:       IDualWriteReconciliationLog,
    private readonly _logger:          ILogger = NULL_LOGGER,
    private readonly _auditStore?:     IAuditEventStore,
    private readonly _correctionLog?:  ICorrectionLogRepository,
  ) {}

  async generate(): Promise<PilotDashboardReadModel> {
    const start = Date.now();
    this._logger.info?.('PilotDashboard: generating');

    const [
      tradesByState,
      paymentFailures,
      reconciliation,
      danglingReservations,
      disputeCounts,
      walletViolations,
      authorizationFailures,
      adminActions,
    ] = await Promise.all([
      this._tradesByState(),
      this._paymentFailures(),
      this._reconciliation(),
      this._danglingReservations(),
      this._disputeCounts(),
      this._walletViolations(),
      this._authorizationFailures(),
      this._adminActions(),
    ]);

    const isHealthy =
      paymentFailures.failedCount === 0 &&
      reconciliation.needsReconciliation === 0 &&
      danglingReservations.danglingCount === 0 &&
      walletViolations.walletsViolated === 0;

    const durationMs = Date.now() - start;

    this._logger.info?.('PilotDashboard: generated', {
      isHealthy, durationMs,
      activeTrades:   tradesByState.totalActive,
      paymentFails:   paymentFailures.failedCount,
      danglingRes:    danglingReservations.danglingCount,
      openDisputes:   disputeCounts.totalOpen,
      walletIssues:   walletViolations.walletsViolated,
      authFailures:   authorizationFailures.totalAuthFailures,
      adminActions:   adminActions.totalActions,
    });

    return {
      tradesByState,
      paymentFailures,
      reconciliation,
      danglingReservations,
      disputeCounts,
      walletViolations,
      authorizationFailures,
      adminActions,
      isHealthy,
      generatedAt: new Date().toISOString(),
      durationMs,
    };
  }

  // ─── Private aggregators ──────────────────────────────────────────────

  private async _tradesByState(): Promise<TradesByStateBlock> {
    const counts: Record<string, number> = {};
    for (const state of Object.values(TradeState)) {
      const trades = await this._tradeRepo.findByState(state, 10_000);
      counts[state] = trades.length;
    }

    const active = (counts[TradeState.PENDING] ?? 0)
      + (counts[TradeState.IN_PAYMENT] ?? 0)
      + (counts[TradeState.PAYMENT_FAILED] ?? 0)
      + (counts[TradeState.IN_ESCROW] ?? 0)
      + (counts[TradeState.WAITING_SELLER] ?? 0)
      + (counts[TradeState.DISPUTED] ?? 0)
      + (counts[TradeState.SUSPENDED] ?? 0);

    const terminal = (counts[TradeState.COMPLETED] ?? 0)
      + (counts[TradeState.CANCELLED] ?? 0)
      + (counts[TradeState.CANCELLED_EXPIRED] ?? 0);

    return {
      pending:          counts[TradeState.PENDING] ?? 0,
      inPayment:        counts[TradeState.IN_PAYMENT] ?? 0,
      paymentFailed:    counts[TradeState.PAYMENT_FAILED] ?? 0,
      inEscrow:         counts[TradeState.IN_ESCROW] ?? 0,
      waitingSeller:    counts[TradeState.WAITING_SELLER] ?? 0,
      disputed:         counts[TradeState.DISPUTED] ?? 0,
      suspended:        counts[TradeState.SUSPENDED] ?? 0,
      completed:        counts[TradeState.COMPLETED] ?? 0,
      cancelled:        counts[TradeState.CANCELLED] ?? 0,
      cancelledExpired: counts[TradeState.CANCELLED_EXPIRED] ?? 0,
      totalActive:      active,
      totalTerminal:    terminal,
    };
  }

  private async _paymentFailures(): Promise<PaymentFailuresBlock> {
    const failed    = await this._paymentRepo.findByStatus(PaymentStatus.FAILED, 100);
    const pending   = await this._paymentRepo.findByStatus(PaymentStatus.PENDING, 10_000);
    const succeeded = await this._paymentRepo.findByStatus(PaymentStatus.SUCCEEDED, 10_000);

    const total = failed.length + pending.length + succeeded.length;
    const rate  = total > 0 ? Math.round((failed.length / total) * 100) : 0;

    return {
      failedCount:     failed.length,
      pendingCount:    pending.length,
      succeededCount:  succeeded.length,
      failureRate:     rate,
      sampleFailedIds: failed.slice(0, 10).map((p) => p.id.value),
    };
  }

  private async _reconciliation(): Promise<ReconciliationBlock> {
    if (!this._reconLog) {
      return { needsReconciliation: 0, resolved: 0, total: 0, sampleEntityIds: [] };
    }

    const needs   = await this._reconLog.findByStatus('NEEDS_RECONCILIATION');
    const resolved = await this._reconLog.findByStatus('RESOLVED');

    return {
      needsReconciliation: needs.length,
      resolved:            resolved.length,
      total:               needs.length + resolved.length,
      sampleEntityIds:     needs.slice(0, 10).map((e) => e.entityId),
    };
  }

  private async _danglingReservations(): Promise<DanglingReservationsBlock> {
    const now     = new Date();
    const expired = await this._reservationRepo.findExpiredActive(now);

    return {
      danglingCount:  expired.length,
      totalActive:    0, // Full active count requires scanning all wallets; deferred to production query.
      sampleIds:      expired.slice(0, 10).map((r) => r.id),
    };
  }

  private async _disputeCounts(): Promise<DisputeCountsBlock> {
    const raised     = await this._disputeRepo.findByState(DisputeState.RAISED);
    const review     = await this._disputeRepo.findByState(DisputeState.UNDER_REVIEW);
    const evidence   = await this._disputeRepo.findByState(DisputeState.EVIDENCE_REQUESTED);
    const resBuyer   = await this._disputeRepo.findByState(DisputeState.RESOLVED_BUYER);
    const resSeller  = await this._disputeRepo.findByState(DisputeState.RESOLVED_SELLER);
    const cancelled  = await this._disputeRepo.findByState(DisputeState.CANCELLED);

    return {
      raised:            raised.length,
      underReview:       review.length,
      evidenceRequested: evidence.length,
      resolvedBuyer:     resBuyer.length,
      resolvedSeller:    resSeller.length,
      cancelled:         cancelled.length,
      totalOpen:         raised.length + review.length + evidence.length,
      totalResolved:     resBuyer.length + resSeller.length + cancelled.length,
    };
  }

  private async _authorizationFailures(): Promise<AuthorizationFailuresBlock> {
    if (!this._auditStore) {
      return {
        total401: 0, total403: 0, total429: 0,
        totalAuthFailures: 0, recentFailures: [],
      };
    }

    const total401 = this._auditStore.countByStatusCode(401);
    const total403 = this._auditStore.countByStatusCode(403);
    const total429 = this._auditStore.countByStatusCode(429);

    const recent = this._auditStore.findByStatusCodes([401, 403], 20);
    const recentFailures = recent.map((e) => ({
      timestamp:     e.timestamp,
      statusCode:    e.statusCode,
      method:        e.method,
      path:          e.path,
      userId:        e.userId,
      ip:            e.ip,
      correlationId: e.correlationId,
    }));

    return {
      total401,
      total403,
      total429,
      totalAuthFailures: total401 + total403,
      recentFailures,
    };
  }

  private async _adminActions(): Promise<AdminActionsBlock> {
    if (!this._correctionLog) {
      return {
        totalActions: 0,
        byStatus: {},
        byActionType: {},
        bySeverity: {},
        recentActions: [],
      };
    }

    // Read all entries (in-memory store is small enough for Phase 1).
    // Production: use a count/aggregate query instead.
    const allEntries = await this._correctionLog.findByAdminId('*');

    // Fallback: if wildcard doesn't work, use store directly.
    let entries = allEntries;
    if (entries.length === 0) {
      const store = (this._correctionLog as any)._store as any[] | undefined;
      if (store) entries = [...store];
    }

    const byStatus:     Record<string, number> = {};
    const byActionType: Record<string, number> = {};
    const bySeverity:   Record<string, number> = {};

    for (const e of entries) {
      byStatus[e.status]         = (byStatus[e.status] ?? 0) + 1;
      byActionType[e.actionType] = (byActionType[e.actionType] ?? 0) + 1;
      bySeverity[e.severity]     = (bySeverity[e.severity] ?? 0) + 1;
    }

    // Sort by executedAt DESC, take top 20.
    const sorted = [...entries].sort((a, b) => b.executedAt.localeCompare(a.executedAt));
    const recentActions = sorted.slice(0, 20).map((e) => ({
      correctionId: e.correctionId,
      actionType:   e.actionType,
      status:       e.status,
      targetId:     e.targetId,
      targetType:   e.targetType,
      initiatedBy:  e.initiatedBy,
      severity:     e.severity,
      summary:      e.summary,
      executedAt:   e.executedAt,
    }));

    return {
      totalActions: entries.length,
      byStatus,
      byActionType,
      bySeverity,
      recentActions,
    };
  }

  private async _walletViolations(): Promise<WalletViolationsBlock> {
    // Scan all wallets via the repo store (in-memory only — production would use a query).
    const violations: { walletId: string; codes: string[] }[] = [];
    let checked = 0;

    // Access in-memory store if available.
    const store = (this._walletRepo as any)._store as Map<string, any> | undefined;
    if (!store) {
      return { walletsChecked: 0, walletsHealthy: 0, walletsViolated: 0, violations: [] };
    }

    for (const [walletId] of store) {
      checked++;
      try {
        const { WalletId } = await import('../../domains/wallet/domain/value-objects/WalletId.vo');
        const wallet  = await this._walletRepo.findById(WalletId.from(walletId));
        if (!wallet) continue;
        const entries = await this._walletRepo.findLedgerEntriesByWalletId(WalletId.from(walletId));
        const result  = this._walletValidator.validate(wallet, entries);
        if (!result.isValid) {
          violations.push({
            walletId,
            codes: result.violations.map((v) => v.code),
          });
        }
      } catch {
        // Skip wallets that fail to load.
      }
    }

    return {
      walletsChecked:  checked,
      walletsHealthy:  checked - violations.length,
      walletsViolated: violations.length,
      violations,
    };
  }
}
