import { TradeMessage } from '../entities/TradeMessage.entity';

/**
 * ITradeMessageRepository — persistence contract for trade messages.
 *
 * Append-only pattern: messages are created and queried but never
 * updated or deleted. This matches the audit/evidence requirements
 * for dispute support.
 */
export interface ITradeMessageRepository {
  /**
   * Append a new message to the store.
   * Throws on duplicate ID (idempotency guard).
   */
  append(message: TradeMessage): Promise<void>;

  /**
   * Load all messages for a trade, ordered by createdAt ASC
   * (oldest first — natural conversation order).
   */
  findByTradeId(tradeId: string): Promise<TradeMessage[]>;

  /**
   * Load only messages flagged as dispute evidence for a trade.
   * Ordered by createdAt ASC.
   */
  findDisputeEvidenceByTradeId(tradeId: string): Promise<TradeMessage[]>;

  /**
   * Load a single message by ID.
   */
  findById(id: string): Promise<TradeMessage | undefined>;

  /**
   * Count messages for a trade (useful for pagination metadata).
   */
  countByTradeId(tradeId: string): Promise<number>;
}
