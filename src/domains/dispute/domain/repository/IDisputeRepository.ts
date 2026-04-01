import { Dispute }       from '../entities/Dispute.entity';
import { DisputeId }     from '../value-objects/DisputeId.vo';
import { DisputeState }  from '../enums/DisputeState.enum';

/**
 * IDisputeRepository — persistence contract for the Dispute aggregate.
 *
 * Implementations must:
 *   - Detect insert vs update via version (0 = new, >0 = existing)
 *   - Enforce optimistic concurrency (AND version = :current in UPDATE)
 *   - Throw ConcurrencyConflictException on version mismatch
 *   - Persist the timeline entries alongside the dispute
 *   - Persist the resolution (if present) alongside the dispute
 */
export interface IDisputeRepository {
  /** Load a dispute by its identity. Returns undefined when not found. */
  findById(id: DisputeId): Promise<Dispute | undefined>;

  /** Find all disputes for a given trade. Ordered by createdAt DESC. */
  findByTradeId(tradeId: string): Promise<Dispute[]>;

  /** Find disputes raised by a specific user. Ordered by createdAt DESC. */
  findByRaisedByUserId(userId: string): Promise<Dispute[]>;

  /** Find disputes in a specific state. Ordered by createdAt ASC (oldest first for processing). */
  findByState(state: DisputeState, limit?: number): Promise<Dispute[]>;

  /** Check whether a dispute exists for a given ID. */
  existsById(id: DisputeId): Promise<boolean>;

  /**
   * Check whether an active (non-terminal) dispute already exists for a trade.
   * Used to prevent duplicate disputes on the same trade.
   */
  existsActiveForTrade(tradeId: string): Promise<boolean>;

  /**
   * Persist the dispute (insert or update).
   * Must enforce optimistic concurrency via version field.
   */
  save(dispute: Dispute): Promise<void>;
}
