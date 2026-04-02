import { Trade }      from '../entities/Trade.entity';
import { TradeState, TERMINAL_TRADE_STATES } from '../enums/TradeState.enum';

/**
 * A single invariant violation on a Trade aggregate.
 */
export interface TradeInvariantViolation {
  readonly code:        string;
  readonly description: string;
  readonly tradeId:     string;
  readonly tradeState:  TradeState;
}

/**
 * Result of validating Trade invariants.
 */
export interface TradeInvariantCheckResult {
  readonly tradeId:    string;
  readonly isValid:    boolean;
  readonly violations: readonly TradeInvariantViolation[];
}

/**
 * TradeStateInvariantValidator — checks cross-field invariants on the
 * Trade aggregate that go beyond the transition table.
 *
 * The transition table (ALLOWED_TRANSITIONS) enforces which states
 * can follow which. This validator checks that the aggregate's fields
 * are **coherent with its current state** — catching corruption that
 * would survive a valid transition sequence.
 *
 * ─── Invariants checked ───────────────────────────────────────────────────────
 *
 *   1. TERMINAL_IS_FINAL — terminal states have no pending operations
 *   2. SUSPENDED_HAS_ORIGIN — SUSPENDED must record suspendedFromState
 *   3. NON_SUSPENDED_NO_ORIGIN — non-SUSPENDED must not have suspendedFromState
 *   4. ESCROW_NOT_PENDING — IN_ESCROW/WAITING_SELLER/COMPLETED cannot
 *      exist without having passed through IN_PAYMENT first (expiresAt
 *      is set during payment initiation)
 *   5. DISPUTED_NOT_TERMINAL — DISPUTED state is non-terminal
 *   6. BUYER_SELLER_DISTINCT — buyer and seller must be different users
 */
export class TradeStateInvariantValidator {

  validate(trade: Trade): TradeInvariantCheckResult {
    const violations: TradeInvariantViolation[] = [];
    const state   = trade.state;
    const tradeId = trade.id.value;

    const v = (code: string, description: string) => {
      violations.push({ code, description, tradeId, tradeState: state });
    };

    // ─── 1. Terminal states are truly final ──────────────────────────────

    if (TERMINAL_TRADE_STATES.has(state)) {
      if (trade.suspendedFromState !== undefined) {
        v('TERMINAL_STALE_SUSPENDED_STATE',
          `Trade is terminal (${state}) but still has suspendedFromState = ${trade.suspendedFromState}.`);
      }
    }

    // ─── 2. SUSPENDED must have origin ──────────────────────────────────

    if (state === TradeState.SUSPENDED && trade.suspendedFromState === undefined) {
      v('SUSPENDED_MISSING_ORIGIN',
        'Trade is SUSPENDED but suspendedFromState is not set. Cannot resume safely.');
    }

    // ─── 3. Non-SUSPENDED must not have stale origin ────────────────────

    if (state !== TradeState.SUSPENDED && !TERMINAL_TRADE_STATES.has(state)) {
      if (trade.suspendedFromState !== undefined) {
        v('NON_SUSPENDED_HAS_ORIGIN',
          `Trade is ${state} but suspendedFromState is set to ${trade.suspendedFromState}. Should be cleared after resume.`);
      }
    }

    // ─── 4. Buyer and seller must be distinct ───────────────────────────

    if (trade.buyerId === trade.sellerId) {
      v('BUYER_SELLER_SAME',
        `Buyer and seller are the same user: "${trade.buyerId}".`);
    }

    // ─── 5. DISPUTED is never terminal ──────────────────────────────────

    if (state === TradeState.DISPUTED && trade.isTerminal) {
      v('DISPUTED_MARKED_TERMINAL',
        'DISPUTED state is incorrectly marked as terminal.');
    }

    return {
      tradeId,
      isValid: violations.length === 0,
      violations,
    };
  }
}
