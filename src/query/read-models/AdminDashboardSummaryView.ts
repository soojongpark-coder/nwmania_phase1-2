/**
 * AdminDashboardSummaryView — aggregate statistics for the admin dashboard.
 *
 * Designed to be computed by a single query service method that aggregates
 * across multiple domains. Not tied to any single entity — this is a
 * projection of system-wide state.
 *
 * ─── Performance note ─────────────────────────────────────────────────────────
 *
 *   In Phase 3, this view is computed on demand by scanning repositories.
 *   In Phase 4+, pre-compute via materialized views or a dedicated stats
 *   table updated by domain event subscribers.
 */

// ─── Per-domain stat blocks ─────────────────────────────────────────────────

export interface TradeSummaryStats {
  readonly totalTrades:    number;
  readonly activeTrades:   number;
  readonly completedTrades: number;
  readonly cancelledTrades: number;
  readonly disputedTrades: number;
  readonly suspendedTrades: number;
}

export interface ListingSummaryStats {
  readonly totalListings:  number;
  readonly activeListings: number;
  readonly soldOutListings: number;
  readonly suspendedListings: number;
}

export interface DisputeSummaryStats {
  readonly totalDisputes:   number;
  readonly openDisputes:    number;
  readonly resolvedDisputes: number;
  readonly cancelledDisputes: number;
}

export interface RiskSummaryStats {
  readonly totalEvaluations: number;
  readonly allowedCount:     number;
  readonly flaggedCount:     number;
  readonly blockedCount:     number;
}

export interface WalletSummaryStats {
  readonly totalWallets:          number;
  readonly activeReservations:    number;
}

// ─── Dashboard view ─────────────────────────────────────────────────────────

export interface AdminDashboardSummaryView {
  readonly trades:    TradeSummaryStats;
  readonly listings:  ListingSummaryStats;
  readonly disputes:  DisputeSummaryStats;
  readonly risk:      RiskSummaryStats;
  readonly wallets:   WalletSummaryStats;

  /** ISO 8601 — when this summary was computed. */
  readonly computedAt: string;
}

/**
 * Build an empty summary (all zeros). Useful as a starting point for
 * incremental aggregation.
 */
export function emptyDashboardSummary(): AdminDashboardSummaryView {
  return {
    trades: {
      totalTrades: 0, activeTrades: 0, completedTrades: 0,
      cancelledTrades: 0, disputedTrades: 0, suspendedTrades: 0,
    },
    listings: {
      totalListings: 0, activeListings: 0,
      soldOutListings: 0, suspendedListings: 0,
    },
    disputes: {
      totalDisputes: 0, openDisputes: 0,
      resolvedDisputes: 0, cancelledDisputes: 0,
    },
    risk: {
      totalEvaluations: 0, allowedCount: 0,
      flaggedCount: 0, blockedCount: 0,
    },
    wallets: {
      totalWallets: 0, activeReservations: 0,
    },
    computedAt: new Date().toISOString(),
  };
}
