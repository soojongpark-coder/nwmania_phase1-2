import { MessageAuthorType } from '../../domains/trade/domain/enums/MessageAuthorType.enum';
import { TradeMessage }      from '../../domains/trade/domain/entities/TradeMessage.entity';

// ─── Message entry ──────────────────────────────────────────────────────────

/**
 * A single message in the thread read model.
 * Flat, serialisable, no domain entities.
 */
export interface TradeMessageReadModel {
  readonly messageId:         string;
  readonly authorId:          string;
  readonly authorType:        MessageAuthorType;
  readonly content:           string;
  readonly isDisputeEvidence: boolean;
  readonly metadata:          Readonly<Record<string, unknown>> | null;
  readonly createdAt:         string;
}

// ─── Thread container ───────────────────────────────────────────────────────

/**
 * TradeMessageThreadReadModel — the full message thread for a trade.
 *
 * Used for:
 *   - Trade detail pages (buyer/seller view)
 *   - Admin inspection panels
 *   - Dispute review (filtered by isDisputeEvidence)
 */
export interface TradeMessageThreadReadModel {
  readonly tradeId:      string;
  readonly messages:     readonly TradeMessageReadModel[];
  readonly totalCount:   number;
  readonly evidenceCount: number;
}

// ─── Projection helper ──────────────────────────────────────────────────────

/**
 * Project a list of TradeMessage entities into a thread read model.
 * Messages should be pre-sorted by createdAt ASC.
 */
export function toTradeMessageThread(
  tradeId:  string,
  messages: readonly TradeMessage[],
): TradeMessageThreadReadModel {
  const projected: TradeMessageReadModel[] = messages.map((m) => ({
    messageId:         m.id,
    authorId:          m.authorId,
    authorType:        m.authorType,
    content:           m.content,
    isDisputeEvidence: m.isDisputeEvidence,
    metadata:          m.metadata,
    createdAt:         m.createdAt.toISOString(),
  }));

  const evidenceCount = projected.filter((m) => m.isDisputeEvidence).length;

  return {
    tradeId,
    messages:     projected,
    totalCount:   projected.length,
    evidenceCount,
  };
}
