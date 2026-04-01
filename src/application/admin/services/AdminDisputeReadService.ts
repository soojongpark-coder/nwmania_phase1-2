import { Result }                    from '../../../shared/domain/result/Result';
import { NotFoundException }         from '../../../shared/domain/exceptions/ApplicationException';
import { ILogger }                   from '../../../infrastructure/logging/Logger';
import { NULL_LOGGER }               from '../../../infrastructure/logging/NullLogger';

import { DisputeId }                 from '../../../domains/dispute/domain/value-objects/DisputeId.vo';
import { IDisputeRepository }        from '../../../domains/dispute/domain/repository/IDisputeRepository';

import { TradeId }                   from '../../../domains/trade/domain/value-objects/TradeId.vo';
import { ITradeRepository }          from '../../../domains/trade/domain/repository/ITradeRepository';
import { ITradeMessageRepository }   from '../../../domains/trade/domain/repository/ITradeMessageRepository';

import {
  AdminDisputeDto,
  AdminDisputeTimelineDto,
  AdminDisputeLinkedTradeDto,
  AdminDisputeMessageSummaryDto,
  AdminDisputeFullDetailDto,
  toAdminDisputeDto,
  toAdminDisputeTimelineDto,
  toAdminDisputeLinkedTradeDto,
  toAdminDisputeMessageSummaryDto,
}                                    from '../dtos/AdminDisputeReadDtos';

/**
 * AdminDisputeReadService — read-only service for admin dispute inspection.
 *
 * ─── Method catalogue ─────────────────────────────────────────────────────────
 *
 *   getDisputeById         — full dispute snapshot
 *   getDisputesByTradeId   — all disputes for a trade
 *   getDisputeTimeline     — the dispute's timeline/state history
 *   getDisputeFullDetail   — dispute + timeline + linked trade + messages
 *
 * ─── Error handling ───────────────────────────────────────────────────────────
 *
 *   All methods return Result<T>. NotFoundException (404) when not found.
 */
export class AdminDisputeReadService {
  private static readonly SERVICE_NAME = 'AdminDisputeReadService';

  constructor(
    private readonly _disputeRepo: IDisputeRepository,
    private readonly _tradeRepo:   ITradeRepository,
    private readonly _messageRepo: ITradeMessageRepository,
    private readonly _logger:      ILogger = NULL_LOGGER,
  ) {}

  // ─── Get dispute by ID ────────────────────────────────────────────────

  async getDisputeById(disputeId: string): Promise<Result<AdminDisputeDto>> {
    this._log('getDisputeById', { disputeId });

    const dispute = await this._disputeRepo.findById(DisputeId.from(disputeId));
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', disputeId));
    }

    return Result.ok(toAdminDisputeDto(dispute));
  }

  // ─── Get disputes by trade ID ─────────────────────────────────────────

  async getDisputesByTradeId(tradeId: string): Promise<Result<AdminDisputeDto[]>> {
    this._log('getDisputesByTradeId', { tradeId });

    const disputes = await this._disputeRepo.findByTradeId(tradeId);
    return Result.ok(disputes.map(toAdminDisputeDto));
  }

  // ─── Get dispute timeline ─────────────────────────────────────────────

  async getDisputeTimeline(disputeId: string): Promise<Result<AdminDisputeTimelineDto>> {
    this._log('getDisputeTimeline', { disputeId });

    const dispute = await this._disputeRepo.findById(DisputeId.from(disputeId));
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', disputeId));
    }

    return Result.ok(toAdminDisputeTimelineDto(disputeId, dispute.timeline));
  }

  // ─── Get full detail (dispute + timeline + trade + messages) ──────────

  async getDisputeFullDetail(disputeId: string): Promise<Result<AdminDisputeFullDetailDto>> {
    this._log('getDisputeFullDetail', { disputeId });

    // 1. Load dispute.
    const dispute = await this._disputeRepo.findById(DisputeId.from(disputeId));
    if (!dispute) {
      return Result.fail(new NotFoundException('Dispute', disputeId));
    }

    // 2. Build dispute DTO + timeline.
    const disputeDto  = toAdminDisputeDto(dispute);
    const timelineDto = toAdminDisputeTimelineDto(disputeId, dispute.timeline);

    // 3. Load linked trade (best-effort — may not exist if deleted).
    let tradeDto: AdminDisputeLinkedTradeDto | null = null;
    try {
      const trade = await this._tradeRepo.findById(TradeId.from(dispute.tradeId));
      if (trade) {
        tradeDto = toAdminDisputeLinkedTradeDto(trade);
      }
    } catch {
      // Trade ID might be invalid format in edge cases — log and continue.
      this._logger.warn?.('Failed to load linked trade', {
        service: AdminDisputeReadService.SERVICE_NAME,
        disputeId,
        tradeId: dispute.tradeId,
      });
    }

    // 4. Load messages for the trade (best-effort).
    let messagesDto: AdminDisputeMessageSummaryDto | null = null;
    try {
      const messages = await this._messageRepo.findByTradeId(dispute.tradeId);
      messagesDto = toAdminDisputeMessageSummaryDto(dispute.tradeId, messages);
    } catch {
      this._logger.warn?.('Failed to load trade messages', {
        service: AdminDisputeReadService.SERVICE_NAME,
        disputeId,
        tradeId: dispute.tradeId,
      });
    }

    return Result.ok<AdminDisputeFullDetailDto>({
      dispute:  disputeDto,
      timeline: timelineDto,
      trade:    tradeDto,
      messages: messagesDto,
    });
  }

  // ─── Private ──────────────────────────────────────────────────────────

  private _log(method: string, context: Record<string, unknown>): void {
    this._logger.debug?.(`${AdminDisputeReadService.SERVICE_NAME}.${method}`, context);
  }
}
