import { DisputeState }    from '../../../domains/dispute/domain/enums/DisputeState.enum';
import { DisputeReason }   from '../../../domains/dispute/domain/enums/DisputeReason.enum';
import { TradeState }      from '../../../domains/trade/domain/enums/TradeState.enum';
import { MessageAuthorType } from '../../../domains/trade/domain/enums/MessageAuthorType.enum';
import { Dispute }         from '../../../domains/dispute/domain/entities/Dispute.entity';
import { Trade }           from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeMessage }    from '../../../domains/trade/domain/entities/TradeMessage.entity';
import { DisputeTimelineEntry } from '../../../domains/dispute/domain/models/DisputeTimelineEntry';

/**
 * AdminDisputeReadDtos — response models for AdminDisputeReadService.
 *
 * Rules:
 *   1. All fields readonly.
 *   2. Timestamps as ISO 8601 strings.
 *   3. Optional values typed as `null`, not `undefined`.
 *   4. No aggregate instances cross the boundary.
 */

// ─── AdminDisputeDto ────────────────────────────────────────────────────────

/** Full dispute snapshot for admin inspection. */
export interface AdminDisputeDto {
  readonly disputeId:      string;
  readonly tradeId:        string;
  readonly raisedByUserId: string;
  readonly againstUserId:  string;
  readonly reason:         DisputeReason;
  readonly description:    string;
  readonly state:          DisputeState;
  readonly assignedTo:     string | null;
  readonly isTerminal:     boolean;
  readonly flagReason:     string | null;
  readonly revokeReason:   string | null;

  readonly resolution: {
    readonly outcome:    string;
    readonly resolvedBy: string;
    readonly reason:     string;
    readonly resolvedAt: string;
  } | null;

  readonly createdAt: string;
  readonly updatedAt: string;
}

export function toAdminDisputeDto(dispute: Dispute): AdminDisputeDto {
  const res = dispute.resolution;
  return {
    disputeId:      dispute.id.value,
    tradeId:        dispute.tradeId,
    raisedByUserId: dispute.raisedByUserId,
    againstUserId:  dispute.againstUserId,
    reason:         dispute.reason,
    description:    dispute.description,
    state:          dispute.state,
    assignedTo:     dispute.assignedTo,
    isTerminal:     dispute.isTerminal,
    flagReason:     null, // Dispute entity doesn't have flagReason; reserved for future
    revokeReason:   null,
    resolution: res ? {
      outcome:    res.outcome,
      resolvedBy: res.resolvedBy,
      reason:     res.reason,
      resolvedAt: res.resolvedAt.toISOString(),
    } : null,
    createdAt: dispute.createdAt.toISOString(),
    updatedAt: dispute.updatedAt.toISOString(),
  };
}

// ─── AdminDisputeTimelineDto ────────────────────────────────────────────────

/** A single entry in the dispute's timeline. */
export interface AdminDisputeTimelineEntryDto {
  readonly id:        string;
  readonly action:    string;
  readonly actorId:   string;
  readonly note:      string | null;
  readonly createdAt: string;
}

/** The full timeline for admin inspection. */
export interface AdminDisputeTimelineDto {
  readonly disputeId: string;
  readonly entries:   readonly AdminDisputeTimelineEntryDto[];
  readonly count:     number;
}

export function toAdminDisputeTimelineDto(
  disputeId: string,
  entries:   readonly DisputeTimelineEntry[],
): AdminDisputeTimelineDto {
  return {
    disputeId,
    entries: entries.map((e) => ({
      id:        e.id,
      action:    e.action,
      actorId:   e.actorId,
      note:      e.note ?? null,
      createdAt: e.createdAt.toISOString(),
    })),
    count: entries.length,
  };
}

// ─── AdminDisputeLinkedTradeDto ─────────────────────────────────────────────

/** Summary of the trade linked to a dispute. */
export interface AdminDisputeLinkedTradeDto {
  readonly tradeId:   string;
  readonly buyerId:   string;
  readonly sellerId:  string;
  readonly state:     TradeState;
  readonly isTerminal: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function toAdminDisputeLinkedTradeDto(trade: Trade): AdminDisputeLinkedTradeDto {
  return {
    tradeId:    trade.id.value,
    buyerId:    trade.buyerId,
    sellerId:   trade.sellerId,
    state:      trade.state,
    isTerminal: trade.isTerminal,
    createdAt:  trade.createdAt.toISOString(),
    updatedAt:  trade.updatedAt.toISOString(),
  };
}

// ─── AdminDisputeMessageSummaryDto ──────────────────────────────────────────

/** Summary of a single message in the trade thread. */
export interface AdminDisputeMessageEntryDto {
  readonly messageId:         string;
  readonly authorId:          string;
  readonly authorType:        MessageAuthorType;
  readonly content:           string;
  readonly isDisputeEvidence: boolean;
  readonly createdAt:         string;
}

/** Message thread summary for a dispute's trade. */
export interface AdminDisputeMessageSummaryDto {
  readonly tradeId:       string;
  readonly totalMessages: number;
  readonly evidenceCount: number;
  readonly messages:      readonly AdminDisputeMessageEntryDto[];
}

export function toAdminDisputeMessageSummaryDto(
  tradeId:  string,
  messages: readonly TradeMessage[],
): AdminDisputeMessageSummaryDto {
  const entries = messages.map((m) => ({
    messageId:         m.id,
    authorId:          m.authorId,
    authorType:        m.authorType,
    content:           m.content,
    isDisputeEvidence: m.isDisputeEvidence,
    createdAt:         m.createdAt.toISOString(),
  }));

  return {
    tradeId,
    totalMessages: entries.length,
    evidenceCount: entries.filter((e) => e.isDisputeEvidence).length,
    messages:      entries,
  };
}

// ─── AdminDisputeFullDetailDto ──────────────────────────────────────────────

/** Combined detail view for a single dispute: dispute + timeline + trade + messages. */
export interface AdminDisputeFullDetailDto {
  readonly dispute:  AdminDisputeDto;
  readonly timeline: AdminDisputeTimelineDto;
  readonly trade:    AdminDisputeLinkedTradeDto | null;
  readonly messages: AdminDisputeMessageSummaryDto | null;
}
