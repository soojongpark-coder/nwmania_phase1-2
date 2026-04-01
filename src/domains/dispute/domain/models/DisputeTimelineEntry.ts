import { v4 as uuidv4 } from 'uuid';

/**
 * Timeline action types — what happened at this point in the dispute.
 */
export type DisputeTimelineAction =
  | 'DISPUTE_RAISED'
  | 'REVIEW_STARTED'
  | 'EVIDENCE_REQUESTED'
  | 'EVIDENCE_SUBMITTED'
  | 'NOTE_ADDED'
  | 'RESOLVED_FOR_BUYER'
  | 'RESOLVED_FOR_SELLER'
  | 'CANCELLED';

/**
 * DisputeTimelineEntry — a single immutable entry in the dispute timeline.
 *
 * The timeline is an append-only audit log of everything that happened
 * during a dispute. Entries are never modified or deleted.
 *
 * Follows the same pattern as TradeStateHistoryEntry — plain data model,
 * not an entity or value object.
 */
export interface DisputeTimelineEntry {
  /** Unique entry identifier (UUID v4). */
  readonly id: string;

  /** What happened. */
  readonly action: DisputeTimelineAction;

  /** Who performed this action (user ID or 'system'). */
  readonly actorId: string;

  /** Optional human-readable note or description. */
  readonly note?: string;

  /** When this entry was recorded. */
  readonly createdAt: Date;
}

/**
 * Create a new timeline entry with an auto-generated ID and timestamp.
 */
export function createTimelineEntry(
  action: DisputeTimelineAction,
  actorId: string,
  note?: string,
): DisputeTimelineEntry {
  return {
    id:        uuidv4(),
    action,
    actorId,
    note,
    createdAt: new Date(),
  };
}

/**
 * Serialisable snapshot of a timeline entry for persistence.
 */
export interface DisputeTimelineEntrySnapshot {
  readonly id:        string;
  readonly action:    DisputeTimelineAction;
  readonly actorId:   string;
  readonly note?:     string;
  readonly createdAt: Date;
}

/**
 * Convert a snapshot back to a timeline entry.
 */
export function reconstitueTimelineEntry(
  snapshot: DisputeTimelineEntrySnapshot,
): DisputeTimelineEntry {
  return {
    id:        snapshot.id,
    action:    snapshot.action,
    actorId:   snapshot.actorId,
    note:      snapshot.note,
    createdAt: new Date(snapshot.createdAt.getTime()),
  };
}
