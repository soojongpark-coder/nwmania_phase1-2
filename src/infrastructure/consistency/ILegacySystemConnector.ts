/**
 * LegacyTradeRecord — the shape of a trade record as stored in the legacy system.
 *
 * Field names intentionally mirror legacy column names for clarity during
 * migration. Values are plain strings/numbers — no domain enums.
 */
export interface LegacyTradeRecord {
  readonly tradeId:        string;
  readonly status:         string;   // legacy status string (e.g. 'COMPLETED', 'CANCEL')
  readonly buyerUserId:    string;
  readonly sellerUserId:   string;
  readonly amount:         number;
  readonly currency:       string;
  readonly createdAt:      string;   // ISO 8601
  readonly updatedAt:      string;   // ISO 8601
}

/**
 * LegacyPaymentRecord — legacy payment record.
 */
export interface LegacyPaymentRecord {
  readonly paymentId:      string;
  readonly tradeId:        string;
  readonly status:         string;   // e.g. 'SUCCESS', 'FAIL', 'PENDING'
  readonly method:         string;   // e.g. 'MILEAGE', 'PG'
  readonly amount:         number;
  readonly currency:       string;
}

/**
 * LegacyWalletRecord — legacy wallet balance snapshot.
 */
export interface LegacyWalletRecord {
  readonly walletId:       string;
  readonly userId:         string;
  readonly balance:        number;   // available (legacy doesn't separate reserved)
  readonly currency:       string;
  readonly updatedAt:      string;
}

/**
 * ILegacySystemConnector — abstraction over the legacy Itemmania system.
 *
 * Implementations may:
 *   - Query the legacy database directly (Phase 3 dev)
 *   - Call a legacy REST API
 *   - Read from a replicated read-only snapshot
 *   - Return stub data for testing
 *
 * All methods are read-only. No mutations.
 */
export interface ILegacySystemConnector {
  /**
   * Fetch a trade record from the legacy system.
   * Returns null when the trade doesn't exist in legacy.
   */
  fetchTrade(tradeId: string): Promise<LegacyTradeRecord | null>;

  /**
   * Fetch a payment record from legacy by trade ID.
   * Returns null when no payment exists.
   */
  fetchPaymentByTradeId(tradeId: string): Promise<LegacyPaymentRecord | null>;

  /**
   * Fetch a wallet balance from legacy by user ID.
   * Returns null when the wallet doesn't exist.
   */
  fetchWalletByUserId(userId: string): Promise<LegacyWalletRecord | null>;
}
