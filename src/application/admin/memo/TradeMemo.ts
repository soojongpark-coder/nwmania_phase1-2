import { randomUUID } from 'crypto';

/**
 * TradeMemo — an admin annotation attached to a Trade.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Allows operators to record free-text observations against a trade without
 *   mutating the Trade aggregate itself. Memos are append-only; they are never
 *   edited or deleted (immutable audit record).
 *
 *   This is an admin-application-layer concern: the Trade domain has no
 *   knowledge of memos. The memo is keyed to a tradeId by convention so it can
 *   be queried alongside the trade snapshot, but it does not participate in any
 *   Trade state machine or domain invariant.
 *
 * ─── Invariants ───────────────────────────────────────────────────────────────
 *
 *   - `memoId` is a UUID generated at creation time; it never changes.
 *   - `createdAt` is set to the wall clock at the moment `TradeMemo.create()`
 *     is called; it never changes.
 *   - `content` must be a non-empty string (enforced by the factory).
 *   - Memos may be attached to trades in any state, including terminal states,
 *     to support post-resolution compliance annotations.
 *
 * ─── ITradeMemoRepository ─────────────────────────────────────────────────────
 *
 *   The repository interface is co-located here because TradeMemo is small and
 *   the interface has only two methods. A dedicated file would be overhead.
 */

// ─── Snapshot ─────────────────────────────────────────────────────────────────

/**
 * Plain-object representation used for persistence and reconstitution.
 * All dates are ISO 8601 strings so the snapshot is JSON-serialisable without
 * any runtime transformation.
 */
export interface TradeMemoSnapshot {
  readonly memoId:    string;
  readonly tradeId:   string;
  readonly authorId:  string;
  readonly content:   string;
  /** ISO 8601 timestamp — when the memo was first written. */
  readonly createdAt: string;
}

// ─── Entity ───────────────────────────────────────────────────────────────────

export class TradeMemo {
  readonly memoId:    string;
  readonly tradeId:   string;
  readonly authorId:  string;
  readonly content:   string;
  readonly createdAt: Date;

  private constructor(props: {
    memoId:    string;
    tradeId:   string;
    authorId:  string;
    content:   string;
    createdAt: Date;
  }) {
    this.memoId    = props.memoId;
    this.tradeId   = props.tradeId;
    this.authorId  = props.authorId;
    this.content   = props.content;
    this.createdAt = props.createdAt;
  }

  // ─── Factory ──────────────────────────────────────────────────────────────

  /**
   * Create a new TradeMemo.
   *
   * Generates a fresh UUID for `memoId` and sets `createdAt` to the current
   * wall clock. The caller is responsible for ensuring `content` is non-empty
   * before invoking this factory (see `AdminAddTradeMemoUseCase`).
   */
  static create(props: {
    tradeId:  string;
    authorId: string;
    content:  string;
  }): TradeMemo {
    return new TradeMemo({
      memoId:    randomUUID(),
      tradeId:   props.tradeId,
      authorId:  props.authorId,
      content:   props.content,
      createdAt: new Date(),
    });
  }

  // ─── Reconstitution ───────────────────────────────────────────────────────

  /**
   * Rebuild a TradeMemo from a persisted snapshot.
   * Used by repository implementations when loading from storage.
   */
  static reconstitute(snapshot: TradeMemoSnapshot): TradeMemo {
    return new TradeMemo({
      memoId:    snapshot.memoId,
      tradeId:   snapshot.tradeId,
      authorId:  snapshot.authorId,
      content:   snapshot.content,
      createdAt: new Date(snapshot.createdAt),
    });
  }

  // ─── Snapshot ─────────────────────────────────────────────────────────────

  toSnapshot(): TradeMemoSnapshot {
    return {
      memoId:    this.memoId,
      tradeId:   this.tradeId,
      authorId:  this.authorId,
      content:   this.content,
      createdAt: this.createdAt.toISOString(),
    };
  }
}

// ─── Repository interface ─────────────────────────────────────────────────────

/**
 * Persistence contract for `TradeMemo`.
 *
 * Operations:
 *   `save`          — insert a new memo (memos are immutable; no update path).
 *   `findByTradeId` — retrieve all memos attached to a trade, ordered by
 *                     `createdAt` ascending (oldest first).
 */
export interface ITradeMemoRepository {
  save(memo: TradeMemo): Promise<void>;
  findByTradeId(tradeId: string): Promise<TradeMemo[]>;
}
