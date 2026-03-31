/**
 * LedgerEntryType — the set of operations that can produce a ledger row.
 *
 * Every change to a WalletAccount's balance is recorded as an immutable
 * WalletLedgerEntry tagged with one of these types. This makes the full
 * history of a wallet reconstructable from the ledger alone.
 *
 * ─── Direction convention ─────────────────────────────────────────────────────
 *
 *   CREDIT                  ─▶  available balance increases
 *   DEBIT                   ─▶  available balance decreases
 *   RESERVATION_CREATED     ─▶  available decreases, reserved increases (net zero)
 *   RESERVATION_RELEASED    ─▶  reserved decreases, available increases (net zero)
 *   RESERVATION_SETTLED     ─▶  reserved decreases, total balance decreases
 *
 * ─── Usage notes ──────────────────────────────────────────────────────────────
 *
 *   - Store as the string value in the DB (e.g. 'CREDIT'), not as an integer.
 *   - Do NOT use LedgerEntryType to determine whether to add/subtract — that
 *     logic lives in WalletBalance. These types exist solely for audit queries.
 */
export enum LedgerEntryType {
  /**
   * Funds were added to the wallet's available balance.
   *
   * Examples: top-up via payment gateway, refund issued, bonus credited.
   */
  CREDIT = 'CREDIT',

  /**
   * Funds were removed from the wallet's available balance.
   *
   * Examples: withdrawal, platform fee, transfer-out to external account.
   * Note: settlement of a reservation is recorded as RESERVATION_SETTLED,
   * not DEBIT — even though both reduce the total balance.
   */
  DEBIT = 'DEBIT',

  /**
   * A reservation was created, moving funds from available to reserved.
   *
   * Produced by WalletAccount.reserve(). Net effect on total balance: zero.
   * The reserved amount is now unavailable for other operations until the
   * reservation is released or settled.
   */
  RESERVATION_CREATED = 'RESERVATION_CREATED',

  /**
   * A reservation was cancelled and the held funds returned to available.
   *
   * Produced by WalletAccount.releaseReservation(). Net effect on total: zero.
   * Example: a trade was cancelled before the funds were transferred.
   */
  RESERVATION_RELEASED = 'RESERVATION_RELEASED',

  /**
   * A reservation was finalised and the held funds were removed from the wallet.
   *
   * Produced by WalletAccount.settleReservation(). Total balance decreases.
   * Example: trade completed, reserved funds disbursed to the counterparty's wallet
   * (which records a CREDIT) via the Payment domain.
   */
  RESERVATION_SETTLED = 'RESERVATION_SETTLED',
}
