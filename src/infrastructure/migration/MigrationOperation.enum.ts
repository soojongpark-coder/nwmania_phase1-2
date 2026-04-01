/**
 * MigrationOperation — the operation being routed.
 *
 * Each operation can have its own rule engine with different rules,
 * priorities, and default targets. This allows gradual migration where
 * listing creation migrates first while trade initiation stays on legacy.
 */
export enum MigrationOperation {
  /** Creating a new listing (any product type). */
  LISTING_CREATION     = 'LISTING_CREATION',

  /** Initiating a new trade (buyer submits buy request). */
  TRADE_INITIATION     = 'TRADE_INITIATION',

  /** Creating/verifying an account listing (GAME_ACCOUNT). */
  ACCOUNT_TRADING      = 'ACCOUNT_TRADING',

  /** Processing a payment. */
  PAYMENT_PROCESSING   = 'PAYMENT_PROCESSING',

  /** Searching / browsing listings. */
  LISTING_SEARCH       = 'LISTING_SEARCH',
}
