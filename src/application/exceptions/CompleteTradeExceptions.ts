import { ApplicationException } from '../../shared/domain/exceptions/ApplicationException';
import { TradeState } from '../../domains/trade/domain/enums/TradeState.enum';

// ─── Re-export for convenience ────────────────────────────────────────────────
//
// All trade-completion exceptions live here so controllers and tests have
// a single import point.


/**
 * Application-layer exceptions for the cross-domain trade completion flow.
 *
 * These are raised by TradeCompletionOrchestrationService when an expected or
 * infrastructure failure occurs. They are wrapped in Result.fail() — never
 * thrown uncaught from the orchestration.
 *
 * ─── Exception map ────────────────────────────────────────────────────────────
 *
 *   TradeNotInEscrowException                      409 — trade is not in IN_ESCROW
 *   TradeCompletionWalletSettlementFailedException 422 — wallet domain rejected settlement
 *   TradeCompletionPersistenceFailedException      500 — trade save failed after wallet
 *                                                        settlement succeeded; orphaned state
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The trade is not in IN_ESCROW state when completion was attempted.
 *
 * HTTP 409 Conflict.
 *
 * Trade completion requires funds to be in escrow (payment confirmed). This
 * exception is raised when the trade is in any other state — including terminal
 * states (COMPLETED, CANCELLED) which reject all further transitions.
 *
 * Common causes:
 *   - Trade has already been completed (COMPLETED is terminal).
 *   - Trade was cancelled before completion.
 *   - Concurrent risk suspension moved the trade to SUSPENDED.
 *   - The trade ID belongs to a trade that never reached IN_ESCROW.
 */
export class TradeNotInEscrowException extends ApplicationException {
  readonly code       = 'TRADE_NOT_IN_ESCROW';
  readonly httpStatus = 409;

  constructor(tradeId: string, currentState: TradeState) {
    super(
      `Trade "${tradeId}" is in state "${currentState}", expected IN_ESCROW. ` +
        `Trade completion requires funds to be held in escrow.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The wallet reservation could not be settled during trade completion.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * Raised when CommitReservedWalletAmountUseCase returns a failure. The trade
 * state is NOT changed — it remains IN_ESCROW. The caller should inspect the
 * `reason` field and resolve the wallet issue before retrying.
 *
 * Common reasons (surfaced in `reason`):
 *   - ReservationNotActiveException — reservation is already SETTLED, RELEASED,
 *     or EXPIRED. The wallet may have been debited by a concurrent operation.
 *   - NotFoundException             — walletId or reservationId does not exist.
 *   - WalletNotOperableException    — wallet is CLOSED (settle not permitted).
 */
export class TradeCompletionWalletSettlementFailedException extends ApplicationException {
  readonly code       = 'WALLET_SETTLEMENT_FAILED';
  readonly httpStatus = 422;

  /** The underlying wallet error message, safe to surface to the caller. */
  readonly reason: string;

  constructor(cause: Error) {
    super(
      `Wallet reservation settlement failed: ${cause.message} ` +
        `Trade state was not changed. Resolve the wallet issue and retry.`,
    );
    this.reason = cause.message;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * The trade persistence step failed after the wallet reservation was already
 * settled, leaving the system in an orphaned (inconsistent) state.
 *
 * HTTP 500 Internal Server Error.
 *
 * ─── What "orphaned state" means ──────────────────────────────────────────────
 *
 *   At the point this exception is raised:
 *     - Wallet: reservation is SETTLED — funds have permanently left the buyer.
 *     - Trade:  still IN_ESCROW in the DB — the completion was not recorded.
 *
 *   The buyer's money is gone but the trade shows no completion record.
 *   This is an infrastructure failure, not a user error.
 *
 * ─── Why we cannot reverse the wallet settlement ─────────────────────────────
 *
 *   SETTLED is a terminal reservation state. There is no "un-settle".
 *   Reversing it would require a new credit transaction on the wallet —
 *   a refund — which is a distinct business operation requiring human approval,
 *   not an automatic compensation.
 *
 * ─── Reconciliation payload ───────────────────────────────────────────────────
 *
 *   This exception carries every field an operator or reconciliation script
 *   needs to identify and resolve the inconsistency without querying the DB:
 *     tradeId       — trade to force-complete
 *     walletId      — wallet already debited
 *     reservationId — reservation in SETTLED status (proof of payment)
 *     settledAmount — how much was taken
 *     currency      — in which denomination
 *     originalError — raw DB error message for debugging
 *
 * ─── Recovery path ────────────────────────────────────────────────────────────
 *
 *   Phase 1 (manual): an operator verifies the reservation is SETTLED and
 *   drives the trade to COMPLETED via an admin endpoint or direct DB update.
 *
 *   Phase 2 (automatic): add an idempotent completion path that, when the
 *   incoming reservationId is already SETTLED and the trade is still IN_ESCROW,
 *   skips the wallet step and calls confirmDelivery + save directly. The client
 *   can safely retry the original request — the second attempt detects the
 *   pre-settled reservation and finishes cleanly without double-debiting.
 */
export class TradeCompletionPersistenceFailedException extends ApplicationException {
  readonly code       = 'TRADE_COMPLETION_PERSISTENCE_FAILED';
  readonly httpStatus = 500;

  /** The trade that should be completed but is still IN_ESCROW in the DB. */
  readonly tradeId: string;
  /** The buyer's wallet that was already debited. */
  readonly walletId: string;
  /** The reservation that is in SETTLED status — proof the wallet was charged. */
  readonly reservationId: string;
  /** Amount that left the wallet, in the smallest currency unit. */
  readonly settledAmount: number;
  /** ISO 4217 currency code. */
  readonly currency: string;
  /** Raw error message from the failed DB write, for debugging. */
  readonly originalError: string;

  constructor(
    reconciliation: {
      tradeId:       string;
      walletId:      string;
      reservationId: string;
      settledAmount: number;
      currency:      string;
    },
    cause: Error,
  ) {
    super(
      `Trade completion persistence failed: ${cause.message}. ` +
        `ORPHANED STATE — wallet reservation "${reconciliation.reservationId}" is SETTLED ` +
        `but trade "${reconciliation.tradeId}" is still IN_ESCROW. ` +
        `The buyer was debited ${reconciliation.settledAmount} ${reconciliation.currency} ` +
        `but the trade was not marked COMPLETED. ` +
        `Resolution: force-complete trade "${reconciliation.tradeId}" using settled ` +
        `reservation "${reconciliation.reservationId}" as proof of payment.`,
    );
    this.tradeId       = reconciliation.tradeId;
    this.walletId      = reconciliation.walletId;
    this.reservationId = reconciliation.reservationId;
    this.settledAmount = reconciliation.settledAmount;
    this.currency      = reconciliation.currency;
    this.originalError = cause.message;
  }
}
