/**
 * AccountStatus — lifecycle state of an AccountListing's verification process.
 *
 * Account trades require seller verification before they can be purchased.
 * This status tracks where the account listing sits in that process,
 * independently of the base Listing's availability status.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   PENDING_VERIFICATION — seller has created the account listing; awaiting
 *                          admin or automated verification before it can go live
 *   VERIFIED             — account details confirmed; listing eligible for trade
 *   FLAGGED              — suspicious activity or discrepancy detected;
 *                          temporarily blocked pending review
 *   REVOKED              — account listing permanently invalidated (terminal)
 *
 * ─── Transition table ─────────────────────────────────────────────────────────
 *
 *   PENDING_VERIFICATION → VERIFIED   (verify)
 *   PENDING_VERIFICATION → FLAGGED    (flag)
 *   VERIFIED             → FLAGGED    (flag)
 *   VERIFIED             → REVOKED    (revoke)
 *   FLAGGED              → VERIFIED   (clearFlag)
 *   FLAGGED              → REVOKED    (revoke)
 *   REVOKED              → (terminal — no outgoing transitions)
 */
export enum AccountStatus {
  PENDING_VERIFICATION = 'PENDING_VERIFICATION',
  VERIFIED             = 'VERIFIED',
  FLAGGED              = 'FLAGGED',
  REVOKED              = 'REVOKED',
}

/** Statuses that permit attribute updates. */
export const EDITABLE_ACCOUNT_STATUSES: ReadonlySet<AccountStatus> = new Set([
  AccountStatus.PENDING_VERIFICATION,
  AccountStatus.VERIFIED,
]);

/** Terminal statuses — no outgoing transitions. */
export const TERMINAL_ACCOUNT_STATUSES: ReadonlySet<AccountStatus> = new Set([
  AccountStatus.REVOKED,
]);

/** Declarative transition table for AccountStatus. */
export const ALLOWED_ACCOUNT_TRANSITIONS: ReadonlyMap<AccountStatus, ReadonlySet<AccountStatus>> =
  new Map([
    [
      AccountStatus.PENDING_VERIFICATION,
      new Set([AccountStatus.VERIFIED, AccountStatus.FLAGGED]),
    ],
    [
      AccountStatus.VERIFIED,
      new Set([AccountStatus.FLAGGED, AccountStatus.REVOKED]),
    ],
    [
      AccountStatus.FLAGGED,
      new Set([AccountStatus.VERIFIED, AccountStatus.REVOKED]),
    ],
    [AccountStatus.REVOKED, new Set()],
  ]);
