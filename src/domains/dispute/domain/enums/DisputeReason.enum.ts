/**
 * DisputeReason — classifies why a dispute was raised.
 *
 * Drives operational dashboards, risk scoring, and resolution policy.
 * The reason is immutable once the dispute is created.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   ITEM_NOT_DELIVERED       — buyer paid but never received the item/account
 *   ITEM_NOT_AS_DESCRIBED    — item/account differs from listing description
 *   ACCOUNT_ACCESS_ISSUE     — buyer cannot access the purchased account
 *   UNAUTHORIZED_TRANSACTION — user claims they did not initiate the trade
 *   OTHER                    — catch-all for cases not covered above
 */
export enum DisputeReason {
  ITEM_NOT_DELIVERED       = 'ITEM_NOT_DELIVERED',
  ITEM_NOT_AS_DESCRIBED    = 'ITEM_NOT_AS_DESCRIBED',
  ACCOUNT_ACCESS_ISSUE     = 'ACCOUNT_ACCESS_ISSUE',
  UNAUTHORIZED_TRANSACTION = 'UNAUTHORIZED_TRANSACTION',
  OTHER                    = 'OTHER',
}
