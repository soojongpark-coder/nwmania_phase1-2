import { Result }                       from '../../shared/domain/result/Result';
import { ListingDetailView }            from './ListingDetailView';
import { TradeOverviewView }            from './TradeOverviewView';
import { AdminDashboardSummaryView }    from './AdminDashboardSummaryView';

/**
 * IReadModelQueryService — unified query interface for optimized read models.
 *
 * All methods are read-only and return flat DTOs. No domain mutations.
 * Implementations may optimize by:
 *   - Caching (via ListingReadCacheService or similar)
 *   - Materialized views (pre-computed joins)
 *   - Dedicated read database replicas
 *   - Elasticsearch projections
 *
 * The interface is intentionally coarse-grained: one method per view.
 * This makes it easy to swap in optimized implementations per method
 * without changing callers.
 */
export interface IReadModelQueryService {
  // ─── Listing ──────────────────────────────────────────────────────────

  /** Enriched listing detail with attributes. */
  getListingDetail(listingId: string): Promise<Result<ListingDetailView>>;

  // ─── Account listing ──────────────────────────────────────────────────

  /**
   * Combined listing + account listing detail.
   * Re-exports from the existing AccountListingDetailReadModel module.
   * Kept here for a single entry point.
   */
  getAccountListingDetail(listingId: string): Promise<Result<import('../account-listing-detail/AccountListingDetailReadModel').AccountListingDetailReadModel>>;

  // ─── Trade ────────────────────────────────────────────────────────────

  /** Trade overview with optional payment/dispute/risk enrichment. */
  getTradeOverview(tradeId: string): Promise<Result<TradeOverviewView>>;

  /** Multiple trade overviews for a user (buyer + seller combined). */
  getTradeOverviewsForUser(userId: string): Promise<Result<readonly TradeOverviewView[]>>;

  // ─── Admin dashboard ──────────────────────────────────────────────────

  /** Aggregate stats across all domains for the admin dashboard. */
  getAdminDashboardSummary(): Promise<Result<AdminDashboardSummaryView>>;
}
