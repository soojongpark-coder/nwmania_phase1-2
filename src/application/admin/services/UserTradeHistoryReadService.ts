import { Result }                        from '../../../shared/domain/result/Result';
import { ILogger }                       from '../../../infrastructure/logging/Logger';
import { NULL_LOGGER }                   from '../../../infrastructure/logging/NullLogger';

import { ITradeRepository }              from '../../../domains/trade/domain/repository/ITradeRepository';
import { Trade }                         from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeState, TERMINAL_TRADE_STATES } from '../../../domains/trade/domain/enums/TradeState.enum';

import { IPaymentRequestRepository }     from '../../../domains/payment/domain/repository/IPaymentRequestRepository';

import { IRiskDecisionLogRepository }    from '../../../domains/risk/domain/repository/IRiskDecisionLogRepository';
import { RiskDecisionLog }               from '../../../domains/risk/domain/model/RiskDecisionLog';

import { IDisputeRepository }            from '../../../domains/dispute/domain/repository/IDisputeRepository';

import {
  UserTradeHistoryDto,
  UserTradeHistoryEntryDto,
  TradePaymentSummaryDto,
  TradeRiskMarkerDto,
}                                        from '../dtos/UserTradeHistoryDtos';

/**
 * UserTradeHistoryReadService — read-only service that assembles a user's
 * complete trade history with payment, risk, and dispute enrichment.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Designed for admin dashboards and risk review panels where an operator
 *   needs a full picture of a user's trading activity across roles
 *   (buyer and seller).
 *
 * ─── Enrichment ───────────────────────────────────────────────────────────────
 *
 *   For each trade, the service optionally loads:
 *     - Payment status (via IPaymentRequestRepository.findByTradeId)
 *     - Risk markers (via IRiskDecisionLogRepository.findByTradeId)
 *     - Dispute presence (via IDisputeRepository.existsActiveForTrade)
 *
 *   Enrichment failures are non-blocking: if a cross-domain lookup fails,
 *   the trade entry is returned with null/empty enrichment fields.
 *
 * ─── No mutations ─────────────────────────────────────────────────────────────
 *
 *   This service never modifies any aggregate or repository.
 */
export class UserTradeHistoryReadService {
  constructor(
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _paymentRepo: IPaymentRequestRepository,
    private readonly _riskLogRepo: IRiskDecisionLogRepository,
    private readonly _disputeRepo: IDisputeRepository,
    private readonly _logger:      ILogger = NULL_LOGGER,
  ) {}

  /**
   * Fetch a user's complete trade history (as buyer + as seller),
   * enriched with payment, risk, and dispute data.
   *
   * Results are ordered by trade createdAt DESC (most recent first).
   */
  async getTradeHistory(userId: string): Promise<Result<UserTradeHistoryDto>> {
    this._logger.info?.('UserTradeHistoryReadService.getTradeHistory', { userId });

    // ─── 1. Load trades (both roles) ────────────────────────────────────

    const [buyerTrades, sellerTrades] = await Promise.all([
      this._tradeRepo.findByBuyerId(userId),
      this._tradeRepo.findBySellerId(userId),
    ]);

    // Deduplicate (a user could theoretically appear in both — defensive).
    const tradeMap = new Map<string, { trade: Trade; role: 'BUYER' | 'SELLER' }>();
    for (const t of buyerTrades)  tradeMap.set(t.id.value, { trade: t, role: 'BUYER' });
    for (const t of sellerTrades) {
      if (!tradeMap.has(t.id.value)) {
        tradeMap.set(t.id.value, { trade: t, role: 'SELLER' });
      }
    }

    // Sort by createdAt DESC.
    const sorted = [...tradeMap.values()].sort(
      (a, b) => b.trade.createdAt.getTime() - a.trade.createdAt.getTime(),
    );

    // ─── 2. Enrich each trade ───────────────────────────────────────────

    const entries: UserTradeHistoryEntryDto[] = [];

    for (const { trade, role } of sorted) {
      const tradeId = trade.id.value;

      // Payment enrichment (best-effort).
      let payment: TradePaymentSummaryDto | null = null;
      try {
        const paymentReq = await this._paymentRepo.findByTradeId(tradeId);
        if (paymentReq) {
          payment = {
            paymentId:    paymentReq.id.value,
            status:       paymentReq.status,
            method:       paymentReq.paymentMethod,
            amount:       paymentReq.amount,
            currency:     paymentReq.currency,
            attemptCount: paymentReq.transactions.length,
          };
        }
      } catch {
        this._logger.warn?.('Failed to load payment for trade', { tradeId });
      }

      // Risk enrichment (best-effort).
      let riskMarkers: TradeRiskMarkerDto[] = [];
      try {
        const riskLogs = await this._riskLogRepo.findByTradeId(tradeId);
        riskMarkers = riskLogs.map((log) => ({
          logId:    log.logId,
          decision: log.decision,
          score:    log.score,
          level:    log.level,
          reason:   log.reason ?? null,
          trigger:  log.trigger,
        }));
      } catch {
        this._logger.warn?.('Failed to load risk logs for trade', { tradeId });
      }

      // Dispute enrichment (best-effort).
      let hasDispute = false;
      try {
        hasDispute = await this._disputeRepo.existsActiveForTrade(tradeId);
      } catch {
        // Also check if the trade state is DISPUTED.
        hasDispute = trade.state === TradeState.DISPUTED;
      }

      entries.push({
        tradeId,
        tradeType:  trade.type,
        state:      trade.state,
        isTerminal: trade.isTerminal,
        buyerId:    trade.buyerId,
        sellerId:   trade.sellerId,
        createdAt:  trade.createdAt.toISOString(),
        updatedAt:  trade.updatedAt.toISOString(),
        userRole:   role,
        payment,
        riskMarkers,
        hasDispute,
      });
    }

    // ─── 3. Compute summary stats ───────────────────────────────────────

    const asBuyer      = entries.filter((e) => e.userRole === 'BUYER').length;
    const asSeller     = entries.filter((e) => e.userRole === 'SELLER').length;
    const activeCount  = entries.filter((e) => !e.isTerminal).length;
    const disputeCount = entries.filter((e) => e.hasDispute || e.state === TradeState.DISPUTED).length;

    return Result.ok({
      userId,
      trades:       entries,
      totalCount:   entries.length,
      asBuyer,
      asSeller,
      activeCount,
      disputeCount,
    });
  }
}
