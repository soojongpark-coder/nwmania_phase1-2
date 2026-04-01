import {
  IndexRecommendation,
  IndexPlan,
  IndexPriority,
}                      from './IndexRecommendation';

/**
 * IndexPlanningService — generates structured index recommendations
 * based on known query patterns from the application layer.
 *
 * This service does NOT execute any DDL. It produces a read-only
 * IndexPlan that a DBA or migration script author can review.
 *
 * Each method returns recommendations for one domain. Call
 * generateFullPlan() to get everything at once.
 */
export class IndexPlanningService {

  // ─── Full plan ────────────────────────────────────────────────────────

  /**
   * Generate the complete index plan across all domains.
   */
  generateFullPlan(): IndexPlan {
    const recommendations: IndexRecommendation[] = [
      ...this.listingIndexes(),
      ...this.listingAttributeIndexes(),
      ...this.tradeIndexes(),
      ...this.walletIndexes(),
      ...this.disputeIndexes(),
      ...this.riskIndexes(),
      ...this.paymentIndexes(),
    ];

    const summary = {
      totalRecommendations: recommendations.length,
      criticalCount:        recommendations.filter((r) => r.priority === 'CRITICAL').length,
      highCount:            recommendations.filter((r) => r.priority === 'HIGH').length,
      mediumCount:          recommendations.filter((r) => r.priority === 'MEDIUM').length,
      lowCount:             recommendations.filter((r) => r.priority === 'LOW').length,
      domains:              [...new Set(recommendations.map((r) => r.domain))],
    };

    return { recommendations, summary, generatedAt: new Date().toISOString() };
  }

  // ─── Listing domain ───────────────────────────────────────────────────

  listingIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'listing', table: 'listings', indexName: 'idx_listings_seller_id',
        columns: ['seller_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM listings WHERE seller_id = ?',
        rationale: 'GetListingsBySeller use case scans by seller_id. Without this, every seller dashboard query is a full table scan.',
        ddlHint: 'CREATE INDEX idx_listings_seller_id ON listings (seller_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'listing', table: 'listings', indexName: 'idx_listings_game_code_status',
        columns: ['game_code', 'status'], type: 'COMPOSITE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM listings WHERE game_code = ? AND status = ?',
        rationale: 'SearchListings filters by game_code + status. Composite index covers both predicates and avoids separate index intersection.',
        ddlHint: 'CREATE INDEX idx_listings_game_code_status ON listings (game_code, status);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'listing', table: 'listings', indexName: 'idx_listings_product_type',
        columns: ['product_type'], type: 'BTREE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM listings WHERE product_type = ?',
        rationale: 'SearchListings and migration routing filter by product_type. Low cardinality but high volume.',
        ddlHint: 'CREATE INDEX idx_listings_product_type ON listings (product_type);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'listing', table: 'listings', indexName: 'idx_listings_active_price',
        columns: ['status', 'price'], type: 'COMPOSITE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM listings WHERE status = \'ACTIVE\' AND price BETWEEN ? AND ?',
        rationale: 'Buyer-facing search with price range filter on active listings.',
        partialFilter: "status = 'ACTIVE'",
        ddlHint: "CREATE INDEX idx_listings_active_price ON listings (price) WHERE status = 'ACTIVE';",
        estimatedTableSize: 'LARGE',
      },
    ];
  }

  // ─── Listing attribute search ─────────────────────────────────────────

  listingAttributeIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'listing', table: 'listing_attributes', indexName: 'idx_listing_attrs_listing_id',
        columns: ['listing_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM listing_attributes WHERE listing_id = ?',
        rationale: 'Every listing detail page loads attributes by listing_id. Without this, attribute fetch is O(N) on the attributes table.',
        ddlHint: 'CREATE INDEX idx_listing_attrs_listing_id ON listing_attributes (listing_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'listing', table: 'listing_attributes', indexName: 'idx_listing_attrs_key_value',
        columns: ['attribute_key', 'attribute_value'], type: 'COMPOSITE', priority: 'HIGH',
        queryPattern: 'SELECT listing_id FROM listing_attributes WHERE attribute_key = ? AND attribute_value = ?',
        rationale: 'Attribute-based search (e.g. server_name = "Bera"). Composite on key+value enables covering index for EQ filters.',
        ddlHint: 'CREATE INDEX idx_listing_attrs_key_value ON listing_attributes (attribute_key, attribute_value);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'listing', table: 'listing_attributes', indexName: 'idx_listing_attrs_numeric',
        columns: ['attribute_key', 'numeric_value'], type: 'COMPOSITE', priority: 'MEDIUM',
        queryPattern: 'SELECT listing_id FROM listing_attributes WHERE attribute_key = ? AND numeric_value >= ?',
        rationale: 'Range queries on numeric attributes (e.g. level >= 200). Requires a separate numeric_value column or cast-friendly index.',
        ddlHint: 'CREATE INDEX idx_listing_attrs_numeric ON listing_attributes (attribute_key, numeric_value) WHERE attribute_type = \'NUMBER\';',
        partialFilter: "attribute_type = 'NUMBER'",
        estimatedTableSize: 'LARGE',
      },
    ];
  }

  // ─── Trade domain ─────────────────────────────────────────────────────

  tradeIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'trade', table: 'trades', indexName: 'idx_trades_buyer_id',
        columns: ['buyer_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM trades WHERE buyer_id = ?',
        rationale: 'User trade history, active trade lookup, risk velocity checks. High frequency query.',
        ddlHint: 'CREATE INDEX idx_trades_buyer_id ON trades (buyer_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'trade', table: 'trades', indexName: 'idx_trades_seller_id',
        columns: ['seller_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM trades WHERE seller_id = ?',
        rationale: 'Seller trade history, admin user lookup.',
        ddlHint: 'CREATE INDEX idx_trades_seller_id ON trades (seller_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'trade', table: 'trades', indexName: 'idx_trades_state',
        columns: ['state'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM trades WHERE state = ?',
        rationale: 'Timeout job scans trades by state (PENDING, IN_PAYMENT, WAITING_SELLER). Background job performance depends on this.',
        ddlHint: 'CREATE INDEX idx_trades_state ON trades (state);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'trade', table: 'trades', indexName: 'idx_trades_state_expires_at',
        columns: ['state', 'expires_at'], type: 'COMPOSITE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM trades WHERE state IN (?, ?) AND expires_at <= NOW()',
        rationale: 'Payment timeout job needs trades in expirable states past their deadline. Composite avoids scanning all trades in those states.',
        ddlHint: 'CREATE INDEX idx_trades_state_expires_at ON trades (state, expires_at);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'trade', table: 'trade_state_history', indexName: 'idx_trade_history_trade_id',
        columns: ['trade_id'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM trade_state_history WHERE trade_id = ? ORDER BY transitioned_at',
        rationale: 'Admin trade timeline inspection. Append-only table, read pattern is always by trade_id.',
        ddlHint: 'CREATE INDEX idx_trade_history_trade_id ON trade_state_history (trade_id, transitioned_at);',
        estimatedTableSize: 'LARGE',
      },
    ];
  }

  // ─── Wallet domain ────────────────────────────────────────────────────

  walletIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'wallet', table: 'wallets', indexName: 'idx_wallets_user_id',
        columns: ['user_id'], type: 'UNIQUE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM wallets WHERE user_id = ?',
        rationale: 'Every payment flow looks up wallet by user_id. Unique constraint also enforces one wallet per user per currency.',
        ddlHint: 'CREATE UNIQUE INDEX idx_wallets_user_id ON wallets (user_id, currency);',
        estimatedTableSize: 'MEDIUM',
      },
      {
        domain: 'wallet', table: 'wallet_ledger', indexName: 'idx_ledger_wallet_id',
        columns: ['wallet_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM wallet_ledger WHERE wallet_id = ? ORDER BY recorded_at',
        rationale: 'Ledger inspection, audit, balance reconstruction. Every wallet audit reads the full ledger by wallet_id.',
        ddlHint: 'CREATE INDEX idx_ledger_wallet_id ON wallet_ledger (wallet_id, recorded_at);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'wallet', table: 'wallet_ledger', indexName: 'idx_ledger_reference',
        columns: ['reference_id', 'reference_type'], type: 'COMPOSITE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM wallet_ledger WHERE reference_id = ? AND reference_type = ?',
        rationale: 'Cross-domain lookup: find ledger entries for a specific trade or operation.',
        ddlHint: 'CREATE INDEX idx_ledger_reference ON wallet_ledger (reference_id, reference_type);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'wallet', table: 'wallet_reservations', indexName: 'idx_reservations_wallet_status',
        columns: ['wallet_id', 'status'], type: 'COMPOSITE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM wallet_reservations WHERE wallet_id = ? AND status = ?',
        rationale: 'Active reservation lookup during payment and audit. Composite avoids scanning terminal reservations.',
        ddlHint: 'CREATE INDEX idx_reservations_wallet_status ON wallet_reservations (wallet_id, status);',
        estimatedTableSize: 'MEDIUM',
      },
      {
        domain: 'wallet', table: 'wallet_reservations', indexName: 'idx_reservations_expired_active',
        columns: ['status', 'expires_at'], type: 'COMPOSITE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM wallet_reservations WHERE status = \'ACTIVE\' AND expires_at <= NOW()',
        rationale: 'Expiry background job scans for active reservations past deadline.',
        partialFilter: "status = 'ACTIVE'",
        ddlHint: "CREATE INDEX idx_reservations_expired_active ON wallet_reservations (expires_at) WHERE status = 'ACTIVE';",
        estimatedTableSize: 'MEDIUM',
      },
    ];
  }

  // ─── Dispute domain ───────────────────────────────────────────────────

  disputeIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'dispute', table: 'disputes', indexName: 'idx_disputes_trade_id',
        columns: ['trade_id'], type: 'BTREE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM disputes WHERE trade_id = ?',
        rationale: 'OpenDispute checks for existing active dispute. AdminDisputeReadService loads disputes by trade. High frequency.',
        ddlHint: 'CREATE INDEX idx_disputes_trade_id ON disputes (trade_id);',
        estimatedTableSize: 'MEDIUM',
      },
      {
        domain: 'dispute', table: 'disputes', indexName: 'idx_disputes_state',
        columns: ['state'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM disputes WHERE state = ?',
        rationale: 'Admin dashboard filters disputes by state (RAISED, UNDER_REVIEW). Background jobs scan by state.',
        ddlHint: 'CREATE INDEX idx_disputes_state ON disputes (state);',
        estimatedTableSize: 'MEDIUM',
      },
      {
        domain: 'dispute', table: 'disputes', indexName: 'idx_disputes_raised_by',
        columns: ['raised_by_user_id'], type: 'BTREE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM disputes WHERE raised_by_user_id = ?',
        rationale: 'User dispute history lookup for risk assessment.',
        ddlHint: 'CREATE INDEX idx_disputes_raised_by ON disputes (raised_by_user_id);',
        estimatedTableSize: 'MEDIUM',
      },
    ];
  }

  // ─── Risk domain ──────────────────────────────────────────────────────

  riskIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'risk', table: 'risk_decision_logs', indexName: 'idx_risk_logs_trade_id',
        columns: ['trade_id'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM risk_decision_logs WHERE trade_id = ?',
        rationale: 'Trade overview enrichment, admin inspection. Every enriched trade view queries risk logs by trade_id.',
        ddlHint: 'CREATE INDEX idx_risk_logs_trade_id ON risk_decision_logs (trade_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'risk', table: 'risk_decision_logs', indexName: 'idx_risk_logs_buyer_id',
        columns: ['buyer_id'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM risk_decision_logs WHERE buyer_id = ? ORDER BY decided_at DESC',
        rationale: 'User risk history for velocity checks and admin review.',
        ddlHint: 'CREATE INDEX idx_risk_logs_buyer_id ON risk_decision_logs (buyer_id, decided_at DESC);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'risk', table: 'risk_decision_logs', indexName: 'idx_risk_logs_decision',
        columns: ['decision'], type: 'BTREE', priority: 'MEDIUM',
        queryPattern: 'SELECT * FROM risk_decision_logs WHERE decision = ?',
        rationale: 'Admin dashboard filters by decision type (FLAG, BLOCK).',
        ddlHint: 'CREATE INDEX idx_risk_logs_decision ON risk_decision_logs (decision);',
        estimatedTableSize: 'LARGE',
      },
    ];
  }

  // ─── Payment domain ───────────────────────────────────────────────────

  paymentIndexes(): IndexRecommendation[] {
    return [
      {
        domain: 'payment', table: 'payment_requests', indexName: 'idx_payments_trade_id',
        columns: ['trade_id'], type: 'UNIQUE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM payment_requests WHERE trade_id = ?',
        rationale: 'ProcessPayment, CancelTrade, and trade overview all look up payment by trade_id. One payment per trade (unique).',
        ddlHint: 'CREATE UNIQUE INDEX idx_payments_trade_id ON payment_requests (trade_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'payment', table: 'payment_requests', indexName: 'idx_payments_payer_id',
        columns: ['payer_id'], type: 'BTREE', priority: 'HIGH',
        queryPattern: 'SELECT * FROM payment_requests WHERE payer_id = ?',
        rationale: 'User payment history for admin and risk review.',
        ddlHint: 'CREATE INDEX idx_payments_payer_id ON payment_requests (payer_id);',
        estimatedTableSize: 'LARGE',
      },
      {
        domain: 'payment', table: 'payment_requests', indexName: 'idx_payments_idempotency_key',
        columns: ['idempotency_key'], type: 'UNIQUE', priority: 'CRITICAL',
        queryPattern: 'SELECT * FROM payment_requests WHERE idempotency_key = ?',
        rationale: 'Idempotency check on every payment initiation. Must be unique and fast.',
        ddlHint: 'CREATE UNIQUE INDEX idx_payments_idempotency_key ON payment_requests (idempotency_key);',
        estimatedTableSize: 'LARGE',
      },
    ];
  }
}
