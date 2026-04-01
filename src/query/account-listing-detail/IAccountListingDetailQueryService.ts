import { Result }                          from '../../shared/domain/result/Result';
import { AccountListingDetailReadModel }   from './AccountListingDetailReadModel';

/**
 * IAccountListingDetailQueryService — query-layer abstraction for loading
 * the combined Listing + AccountListing detail view.
 *
 * Implementations resolve both aggregates and project them into a single
 * AccountListingDetailReadModel. This is a read-only service — no domain
 * mutations or orchestration logic.
 *
 * ─── Lookup strategies ────────────────────────────────────────────────────────
 *
 *   - `getByListingId(listingId)` — find by the base listing's ID
 *   - `getByAccountListingId(accountListingId)` — find by the account listing's own ID
 *
 * Both return Result.fail(NotFoundException) when no match is found.
 *
 * ─── Implementation options ───────────────────────────────────────────────────
 *
 *   - In-memory: resolve from repositories directly (dev / test)
 *   - Denormalised view: pre-computed join table (production)
 *   - Elasticsearch: enriched search document (Phase 3+)
 */
export interface IAccountListingDetailQueryService {
  /**
   * Load the detail view by the base Listing's ID.
   *
   * Returns the combined Listing + AccountListing detail, or
   * Result.fail() if no listing or account listing is found.
   */
  getByListingId(listingId: string): Promise<Result<AccountListingDetailReadModel>>;

  /**
   * Load the detail view by the AccountListing's own ID.
   *
   * Returns the combined Listing + AccountListing detail, or
   * Result.fail() if not found.
   */
  getByAccountListingId(accountListingId: string): Promise<Result<AccountListingDetailReadModel>>;
}
