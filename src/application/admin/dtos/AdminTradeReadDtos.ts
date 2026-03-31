import { TradeState } from '../../../domains/trade/domain/enums/TradeState.enum';
import { TradeType }  from '../../../domains/trade/domain/enums/TradeType.enum';
import { Trade }      from '../../../domains/trade/domain/entities/Trade.entity';
import { TradeStateHistoryEntry } from '../../../domains/trade/domain/repository/TradeStateHistoryEntry';

/**
 * AdminTradeReadDtos — response models for `AdminTradeReadService`.
 *
 * ─── Design rules ─────────────────────────────────────────────────────────────
 *
 *   1. All fields are `readonly`.
 *   2. All timestamps are ISO 8601 strings — no `Date` objects cross the
 *      service boundary so callers need no runtime conversion.
 *   3. Optional / missing values are typed as `null`, never `undefined`, so
 *      JSON serialisation always produces a key with an explicit null value.
 *   4. Domain enum types (`TradeState`, `TradeType`) are kept in the interfaces
 *      because these DTOs only span the Trade domain. Cross-domain fields
 *      (e.g. `paymentStatus`) are typed as `string | null` to avoid importing
 *      Payment-domain enums into Trade-domain DTOs.
 *   5. No aggregate instances, value objects, or domain events cross this
 *      boundary.
 *
 * ─── DTO catalogue ────────────────────────────────────────────────────────────
 *
 *   AdminTradeDto              — full trade snapshot (getTradeById)
 *   AdminTradeStateHistoryDto  — audit log of all state transitions (getTradeStateHistory)
 *   AdminTradeTimestampsDto    — creation / mutation / expiry timestamps (getTradeTimestamps)
 *   AdminTradePaymentLinkDto   — cross-domain payment reference (getLinkedPaymentId)
 */

// ─────────────────────────────────────────────────────────────────────────────
// AdminTradeDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Full trade snapshot returned by `AdminTradeReadService.getTradeById()`.
 *
 * Captures every scalar field an operator needs to understand the current
 * state of a trade without having to join other tables.
 */
export interface AdminTradeDto {
  /** UUID of the trade. */
  readonly tradeId: string;

  /** Trade modality (e.g. ITEM_FOR_CASH). */
  readonly tradeType: TradeType;

  /** Platform user ID of the buyer. */
  readonly buyerId: string;

  /** Platform user ID of the seller. */
  readonly sellerId: string;

  /** Current lifecycle state. */
  readonly state: TradeState;

  /**
   * `true` when no further state transitions are possible
   * (COMPLETED, CANCELLED, CANCELLED_EXPIRED).
   */
  readonly isTerminal: boolean;

  /**
   * The state the trade was in before SUSPENDED.
   * Non-null only when `state === SUSPENDED`; null in all other states.
   * Used by operators to predict which state the trade will resume to when
   * the risk flag is resolved.
   */
  readonly suspendedFromState: TradeState | null;

  /**
   * Payment deadline as an ISO 8601 string.
   * `null` for trades that were not created from a listing and therefore
   * have no automatic expiry window.
   */
  readonly expiresAt: string | null;

  /** ISO 8601 timestamp of trade creation (= PENDING entered). */
  readonly createdAt: string;

  /** ISO 8601 timestamp of the most recent state mutation. */
  readonly updatedAt: string;
}

/**
 * Map a Trade aggregate to `AdminTradeDto`.
 *
 * Uses only public aggregate getters — never bypasses encapsulation.
 */
export function toAdminTradeDto(trade: Trade): AdminTradeDto {
  return {
    tradeId:            trade.id.value,
    tradeType:          trade.type,
    buyerId:            trade.buyerId,
    sellerId:           trade.sellerId,
    state:              trade.state,
    isTerminal:         trade.isTerminal,
    suspendedFromState: trade.suspendedFromState ?? null,
    expiresAt:          trade.expiresAt?.toISOString() ?? null,
    createdAt:          trade.createdAt.toISOString(),
    updatedAt:          trade.updatedAt.toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminTradeStateHistoryDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single entry from the `trade_state_history` audit log.
 *
 * Maps directly to a `TradeStateHistoryEntry` row with timestamps serialised
 * to ISO 8601 strings.
 */
export interface AdminTradeStateHistoryEntryDto {
  /** UUID — unique identifier for this history row. */
  readonly entryId: string;

  /**
   * The state the trade was transitioning FROM.
   * `null` for the very first entry (creation has no prior state).
   */
  readonly fromState: TradeState | null;

  /** The state the trade transitioned INTO. */
  readonly toState: TradeState;

  /** ISO 8601 timestamp of the transition. */
  readonly transitionedAt: string;

  /**
   * Correlation ID from the originating HTTP request or domain event.
   * Links this entry to related log lines.
   */
  readonly correlationId: string;

  /**
   * User or system actor that triggered the transition.
   * `'system'` for PSP webhooks and background jobs.
   * A user UUID for explicit user actions (cancel, dispute, etc.).
   */
  readonly triggeredBy: string;

  /**
   * Optional human-readable note about why the transition occurred.
   * Set for CANCELLED and DISPUTED entries; `undefined` for routine transitions.
   */
  readonly reason: string | undefined;
}

/**
 * Full state history for a single trade, ordered oldest-first.
 *
 * Returned by `AdminTradeReadService.getTradeStateHistory()`.
 */
export interface AdminTradeStateHistoryDto {
  /** The trade this history belongs to. */
  readonly tradeId: string;

  /** All history entries, ordered by `transitionedAt` ascending. */
  readonly entries: AdminTradeStateHistoryEntryDto[];

  /**
   * Total number of recorded transitions.
   * Always equals `entries.length`.
   * Convenience field so callers need not inspect the array to know the count.
   */
  readonly entryCount: number;
}

/**
 * Map a single `TradeStateHistoryEntry` to its DTO representation.
 */
export function toAdminTradeStateHistoryEntryDto(
  entry: TradeStateHistoryEntry,
): AdminTradeStateHistoryEntryDto {
  return {
    entryId:        entry.id,
    fromState:      entry.fromState,
    toState:        entry.toState,
    transitionedAt: entry.transitionedAt.toISOString(),
    correlationId:  entry.correlationId,
    triggeredBy:    entry.triggeredBy,
    reason:         entry.reason,
  };
}

/**
 * Assemble an `AdminTradeStateHistoryDto` from raw history entries.
 *
 * @param tradeId  The trade UUID this history belongs to.
 * @param entries  Entries already sorted ascending by the repository.
 */
export function toAdminTradeStateHistoryDto(
  tradeId: string,
  entries: TradeStateHistoryEntry[],
): AdminTradeStateHistoryDto {
  const mapped = entries.map(toAdminTradeStateHistoryEntryDto);
  return {
    tradeId,
    entries:    mapped,
    entryCount: mapped.length,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminTradeTimestampsDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Dedicated timestamps view returned by `AdminTradeReadService.getTradeTimestamps()`.
 *
 * Useful for operators and scripts that only need temporal metadata — avoids
 * transmitting the full trade payload when only dates are needed.
 */
export interface AdminTradeTimestampsDto {
  /** The trade whose timestamps are being described. */
  readonly tradeId: string;

  /** ISO 8601 — when the trade was created (PENDING state entered). */
  readonly createdAt: string;

  /** ISO 8601 — when the trade last changed state. */
  readonly updatedAt: string;

  /**
   * ISO 8601 — payment deadline.
   * `null` when the trade has no automatic expiry window (was not created
   * from a listing purchase, or the listing used a custom no-expiry policy).
   */
  readonly expiresAt: string | null;
}

/**
 * Map a Trade aggregate to `AdminTradeTimestampsDto`.
 */
export function toAdminTradeTimestampsDto(trade: Trade): AdminTradeTimestampsDto {
  return {
    tradeId:   trade.id.value,
    createdAt: trade.createdAt.toISOString(),
    updatedAt: trade.updatedAt.toISOString(),
    expiresAt: trade.expiresAt?.toISOString() ?? null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// AdminTradePaymentLinkDto
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cross-domain payment reference returned by `AdminTradeReadService.getLinkedPaymentId()`.
 *
 * A trade has at most one `PaymentRequest`. This DTO answers:
 *   - Has payment been initiated for this trade yet?
 *   - If so, what is the payment UUID and its current status?
 *
 * ─── Why `paymentStatus` is typed as `string | null` ─────────────────────────
 *
 *   `AdminTradeReadDtos` belongs to the Trade slice of the admin layer.
 *   Importing `PaymentStatus` from the Payment domain would create a
 *   cross-domain compile-time dependency inside the Trade DTO module.
 *   Using `string | null` keeps the DTO serialisation-first: callers can
 *   compare the value against the `PaymentStatus` enum entries, which are
 *   plain strings at runtime.
 */
export interface AdminTradePaymentLinkDto {
  /** The trade UUID this link describes. */
  readonly tradeId: string;

  /**
   * UUID of the associated `PaymentRequest`.
   * `null` when the buyer has not yet initiated payment (trade is still
   * PENDING or was cancelled before payment started).
   */
  readonly paymentId: string | null;

  /**
   * `true` when a `PaymentRequest` exists for this trade.
   * Convenience flag so callers need not null-check `paymentId`.
   */
  readonly hasPayment: boolean;

  /**
   * Current status of the `PaymentRequest` (e.g. `'PENDING'`, `'SUCCEEDED'`).
   * `null` when `hasPayment` is `false`.
   */
  readonly paymentStatus: string | null;
}
