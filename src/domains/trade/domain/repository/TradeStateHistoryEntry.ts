import { TradeState } from '../enums/TradeState.enum';

/**
 * A single entry in the Trade state history log.
 *
 * The state history is an append-only, immutable audit trail of every
 * transition a Trade aggregate has passed through. It is written alongside
 * every call to `ITradeRepository.save()` that results in a state change.
 *
 * ─── Why a separate type? ─────────────────────────────────────────────────────
 *
 *   The Trade aggregate itself only stores the *current* state. The history
 *   repository exists purely for auditing, dispute resolution, and analytics.
 *   It is never read back by the Trade aggregate — it flows only outward.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Maps 1:1 to a `trade_state_history` table row.
 *   Primary key: `id` (UUID).
 *   Indexed: `tradeId` (for fast per-trade lookups).
 *
 * ─── Immutability ─────────────────────────────────────────────────────────────
 *
 *   All fields are readonly. Once an entry is appended it must never be
 *   updated or deleted — treat the table as a write-once log.
 */
export interface TradeStateHistoryEntry {
  /** UUID — unique identifier for this history row. */
  readonly id: string;

  /** The trade this entry belongs to. */
  readonly tradeId: string;

  /**
   * The state the trade was transitioning FROM.
   * Null only for the very first entry (creation), which has no prior state.
   */
  readonly fromState: TradeState | null;

  /** The state the trade transitioned INTO. */
  readonly toState: TradeState;

  /** Wall-clock timestamp of the transition. */
  readonly transitionedAt: Date;

  /**
   * Correlation ID from the originating HTTP request or domain event.
   * Links this history entry to the log lines that caused it.
   */
  readonly correlationId: string;

  /**
   * ID of the user or system actor that triggered the transition.
   * 'system' for transitions triggered by event handlers (e.g. PSP webhook).
   * A user UUID for transitions triggered by explicit user actions.
   */
  readonly triggeredBy: string;

  /**
   * Optional human-readable note about why the transition occurred.
   * Set for CANCELLED and DISPUTED transitions; undefined otherwise.
   */
  readonly reason?: string;
}
