import { Result }                from '../../shared/domain/result/Result';
import { ListingSearchCriteria } from './ListingSearchCriteria';
import { ListingSearchResult }   from './ListingSearchResult';

/**
 * IListingSearchQueryService — query-layer abstraction for attribute-aware
 * listing search.
 *
 * Implementations may be backed by:
 *   - In-memory filtering (Phase 3 development / testing)
 *   - Elasticsearch / OpenSearch (production Phase 3+)
 *   - PostgreSQL full-text + JSONB queries (intermediate option)
 *
 * The interface is intentionally simple — a single `search()` method that
 * accepts criteria and returns paginated results. This makes it easy to
 * swap implementations without changing use cases or controllers.
 *
 * All attribute filtering, base filtering, and pagination are handled
 * by the implementation. The caller only constructs the criteria.
 */
export interface IListingSearchQueryService {
  /**
   * Search listings by combined base and attribute criteria.
   *
   * Returns a paginated result set. If no listings match, the items
   * array is empty and total is 0 — this is not a failure.
   *
   * Failures (e.g. search index unavailable) are returned as
   * Result.fail().
   */
  search(criteria: ListingSearchCriteria): Promise<Result<ListingSearchResult>>;
}
