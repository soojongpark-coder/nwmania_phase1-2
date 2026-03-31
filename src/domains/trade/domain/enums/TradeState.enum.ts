/**
 * TradeState — every legal state a Trade aggregate can occupy.
 *
 * ─── Full state machine ────────────────────────────────────────────────────────
 *
 *                    ┌────────────┐
 *             ┌─────▶│  PENDING   │◀─────────────────┐
 *             │      └─────┬──────┘                   │
 *             │            │ initiatePayment()         │ retryPayment()
 *             │            ▼                           │
 *             │      ┌─────────────┐                  │
 *             │      │ IN_PAYMENT  │                   │
 *             │      └──────┬──────┘                  │
 *             │    ┌────────┴────────┐                 │
 *             │    │ succeeded       │ failed           │
 *             │    ▼                 ▼                 │
 *             │ ┌──────────┐  ┌──────────────┐        │
 *             │ │IN_ESCROW │  │PAYMENT_FAILED│────────┘
 *             │ └──┬───┬───┘  └──────┬───────┘
 *             │    │   │             │ cancel() (limit exceeded)
 *             │    │   │requestSeller│Confirmation()
 *             │    │   ▼             ▼
 *             │    │ ┌────────────────┐
 *             │    │ │WAITING_SELLER  │  ← seller must confirm
 *             │    │ └────┬──┬────────┘
 *             │    │confirm()│         ┌───────────┐
 *             │    └────────┘└────────▶│ CANCELLED │◀── cancel() from any non-terminal
 *             │             │          └───────────┘
 *             │             │dispute()
 *             │             ├───────────────────────┐
 *             │             │                       ▼
 *             │             │                 ┌──────────┐
 *             │             │                 │ DISPUTED │
 *             │             │                 └──────────┘
 *             │             │suspend()
 *             │             ├─────────────────────────────┐
 *             │             │                             ▼
 *             │             │                        ┌──────────┐
 *             │             │                        │ SUSPENDED│
 *             │             │                        └────┬─────┘
 *             │             │                             │ resume()
 *             └─────────────┘◀────────────────────────────┘
 *                           │
 *                           ▼
 *                    ┌───────────┐
 *                    │ COMPLETED │  ← terminal
 *                    └───────────┘
 *
 * ─── Terminal states ──────────────────────────────────────────────────────────
 *
 *   COMPLETED, CANCELLED, and CANCELLED_EXPIRED are terminal.
 *   No transition out of them is allowed.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store state as the enum string value (e.g. 'IN_ESCROW') in the database,
 *   not as an integer ordinal. This makes the DB column human-readable and
 *   resilient to future enum reordering.
 */
export enum TradeState {
  /**
   * Offer has been matched. Awaiting payment initiation by the buyer.
   * Initial state for all new trades.
   */
  PENDING = 'PENDING',

  /**
   * Payment has been initiated with the payment provider.
   * Awaiting PSP confirmation (success or failure).
   */
  IN_PAYMENT = 'IN_PAYMENT',

  /**
   * PSP returned a failure. The trade may be retried (back to IN_PAYMENT)
   * or cancelled if retry limit is exceeded.
   */
  PAYMENT_FAILED = 'PAYMENT_FAILED',

  /**
   * Payment succeeded. Funds are held in escrow pending both parties'
   * confirmation of the item exchange.
   */
  IN_ESCROW = 'IN_ESCROW',

  /**
   * Funds are in escrow; the seller has been notified and must confirm
   * they have dispatched / will hand over the item before funds are released.
   *
   * Transitioned into via `requestSellerConfirmation()` from IN_ESCROW.
   * The trade completes when the seller calls `confirmDelivery()`, or may be
   * disputed / cancelled if the seller does not respond in time.
   */
  WAITING_SELLER = 'WAITING_SELLER',

  /**
   * Both parties have confirmed the exchange.
   * Funds are released to the seller.
   * TERMINAL — no further transitions allowed.
   */
  COMPLETED = 'COMPLETED',

  /**
   * Trade was cancelled before completion.
   * May be cancelled by the buyer, seller, or system (e.g. payment expiry).
   * TERMINAL — no further transitions allowed.
   */
  CANCELLED = 'CANCELLED',

  /**
   * A party has raised a dispute. Trade is blocked pending manual review.
   * Resolves to COMPLETED (admin rules in favour) or CANCELLED.
   */
  DISPUTED = 'DISPUTED',

  /**
   * The Risk domain has flagged this trade and blocked progression.
   * Resumes to PENDING (pre-payment) or IN_ESCROW (post-payment) once
   * the risk flag is resolved.
   */
  SUSPENDED = 'SUSPENDED',

  /**
   * The buyer did not complete payment within the allowed time window.
   * The trade was automatically cancelled by the expiration job.
   * Any active wallet reservation is released on transition.
   * TERMINAL — no further transitions allowed.
   */
  CANCELLED_EXPIRED = 'CANCELLED_EXPIRED',
}

/** The set of states from which no further transition is possible. */
export const TERMINAL_TRADE_STATES = new Set<TradeState>([
  TradeState.COMPLETED,
  TradeState.CANCELLED,
  TradeState.CANCELLED_EXPIRED,
]);
