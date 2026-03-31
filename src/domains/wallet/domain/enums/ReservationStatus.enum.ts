/**
 * ReservationStatus — the lifecycle of a WalletReservation.
 *
 * A reservation starts ACTIVE and transitions exactly once to a terminal state.
 * Terminal states are: SETTLED, RELEASED, EXPIRED.
 *
 * ─── State machine ────────────────────────────────────────────────────────────
 *
 *         ┌─────────────────────────────────────────────────────┐
 *         │                     ACTIVE                          │
 *         └──────────────────┬──────────────┬───────────────────┘
 *                            │              │              │
 *               settle()     │  release()   │   expire()   │
 *                            ▼              ▼              ▼
 *                        SETTLED       RELEASED         EXPIRED
 *                       (terminal)    (terminal)       (terminal)
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value (e.g. 'ACTIVE'), not as an integer ordinal.
 *   This makes DB rows human-readable and resilient to future enum reordering.
 */
export enum ReservationStatus {
  /**
   * The reservation is live — the held amount is deducted from the wallet's
   * available balance and blocked from other operations.
   * Initial state for all new reservations.
   */
  ACTIVE = 'ACTIVE',

  /**
   * The reservation was finalised and the held amount disbursed.
   * The funds have left the wallet (recorded as RESERVATION_SETTLED in the ledger).
   * TERMINAL — no further transitions.
   */
  SETTLED = 'SETTLED',

  /**
   * The reservation was cancelled and the held amount returned to available.
   * The funds are still in the wallet (recorded as RESERVATION_RELEASED in the ledger).
   * TERMINAL — no further transitions.
   */
  RELEASED = 'RELEASED',

  /**
   * The reservation's expiry time was reached before it was settled or released.
   * A background job (or scheduled task) drives reservations to this state.
   * The held amount is returned to available balance on expiry.
   * TERMINAL — no further transitions.
   */
  EXPIRED = 'EXPIRED',
}

/** Terminal reservation states — no transition is possible from these. */
export const TERMINAL_RESERVATION_STATUSES = new Set<ReservationStatus>([
  ReservationStatus.SETTLED,
  ReservationStatus.RELEASED,
  ReservationStatus.EXPIRED,
]);
