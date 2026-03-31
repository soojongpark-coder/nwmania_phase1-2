/**
 * WalletStatus — the operational state of a WalletAccount.
 *
 * ─── State machine ────────────────────────────────────────────────────────────
 *
 *         ┌──────────────────────────────────┐
 *         │              ACTIVE              │
 *         └────────────────┬─────────────────┘
 *              freeze()    │     unfreeze()
 *                 ┌────────▼───────┐
 *                 │    FROZEN      │◀───────────┐
 *                 └────────┬───────┘            │
 *                          │ unfreeze()         │ freeze()
 *                          └────────────────────┘
 *
 *   close() is allowed from ACTIVE or FROZEN, but only if total balance is zero
 *   and there are no active reservations.
 *
 *         ACTIVE ──▶ CLOSED   (balance = 0, no active reservations)
 *         FROZEN ──▶ CLOSED   (balance = 0, no active reservations)
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store as the string value (e.g. 'ACTIVE'), not as an integer ordinal.
 */
export enum WalletStatus {
  /**
   * The wallet is fully operational.
   * Credits, debits, and reservations are all permitted.
   */
  ACTIVE = 'ACTIVE',

  /**
   * The wallet has been temporarily frozen by an admin or risk system.
   * Debits and new reservations are blocked; credits may still be accepted
   * (implementation policy — the aggregate enforces no credits either).
   * Can be unfrozen to ACTIVE.
   */
  FROZEN = 'FROZEN',

  /**
   * The wallet has been permanently closed.
   * All operations are blocked. Closing requires a zero total balance
   * and no active reservations.
   * TERMINAL — no transitions out of CLOSED.
   */
  CLOSED = 'CLOSED',
}
