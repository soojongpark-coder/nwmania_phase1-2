import { TradeState } from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }  from '../../../domains/trade/domain/enums/TradeType.enum';

/**
 * A single entry in the Phase 1 state timeline.
 *
 * Phase 1 limitation: the Trade aggregate does not persist a full event log.
 * The timeline is reconstructed from the two timestamps stored on the snapshot:
 *   - `createdAt` → the PENDING entry (always present)
 *   - `updatedAt` → the most-recent transition (present when state ≠ PENDING)
 *
 * Phase 2: replace with a full, event-sourced history from the event store.
 */
export interface AdminTradeStateEntry {
  /** The state entered at this point. */
  readonly state: TradeState;
  /** Wall-clock time when this state was entered. */
  readonly enteredAt: Date;
  /**
   * Optional human-readable note about this entry.
   * Used to surface `suspendedFromState` context when the trade is SUSPENDED.
   */
  readonly note?: string;
}

/**
 * Response model for GET /api/v1/admin/trades/:tradeId
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   tradeId            — UUID.
 *   tradeType          — e.g. ITEM_FOR_CASH.
 *   buyerId / sellerId — User IDs of the participants.
 *   state              — Current lifecycle state.
 *   isTerminal         — true when no further transitions are possible.
 *   suspendedFromState — Only set when state === SUSPENDED. The state the trade
 *                        will resume to when the risk flag is cleared.
 *   stateHistory       — Phase 1: 1–2 entries reconstructed from timestamps.
 *                        Phase 2: full event-sourced list.
 *   createdAt          — When the trade was created (= PENDING entered).
 *   updatedAt          — When the trade last changed state.
 */
export interface AdminTradeDetailDto {
  readonly tradeId:            string;
  readonly tradeType:          TradeType;
  readonly buyerId:            string;
  readonly sellerId:           string;
  readonly state:              TradeState;
  readonly isTerminal:         boolean;
  readonly suspendedFromState: TradeState | null;
  readonly stateHistory:       AdminTradeStateEntry[];
  readonly createdAt:          Date;
  readonly updatedAt:          Date;
}
