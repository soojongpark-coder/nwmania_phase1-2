import { Result }                from '../../shared/domain/result/Result';
import { Listing, ListingSnapshot } from '../../domains/listing/domain/entities/Listing.entity';
import { ListingStatus }         from '../../domains/listing/domain/enums/ListingStatus.enum';
import { TERMINAL_LISTING_STATUSES } from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AttributeValueType }    from '../../domains/listing/domain/enums/AttributeValueType.enum';
import { IListingSearchQueryService } from './IListingSearchQueryService';
import {
  ListingSearchCriteria,
  DEFAULT_SEARCH_LIMIT,
  MAX_SEARCH_LIMIT,
}                                from './ListingSearchCriteria';
import {
  ListingSearchResult,
  ListingSearchResultItem,
  AttributeReadModel,
}                                from './ListingSearchResult';
import {
  AttributeFilter,
  AttributeFilterOperator,
}                                from './AttributeFilter';

/**
 * In-memory implementation of IListingSearchQueryService.
 *
 * Designed for development and testing — scans all listings in the
 * provided store and applies filters in application code. Not suitable
 * for production workloads with large data sets.
 *
 * Accepts a `ListingSnapshot` provider function so it can work with
 * any storage backend (InMemoryListingRepository, test fixtures, etc.)
 * without coupling to a specific repository implementation.
 *
 * @example
 * const repo = new InMemoryListingRepository();
 * const queryService = new InMemoryListingSearchQueryService(
 *   () => Array.from(repo._store.values()),
 * );
 */
export class InMemoryListingSearchQueryService implements IListingSearchQueryService {
  private readonly _snapshotProvider: () => ListingSnapshot[];

  /**
   * @param snapshotProvider A function that returns all listing snapshots
   *                         to scan. Called on every search() invocation.
   */
  constructor(snapshotProvider: () => ListingSnapshot[]) {
    this._snapshotProvider = snapshotProvider;
  }

  async search(criteria: ListingSearchCriteria): Promise<Result<ListingSearchResult>> {
    const limit  = Math.min(criteria.limit ?? DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);
    const offset = criteria.offset ?? 0;

    // 1. Load all snapshots and reconstitute to get attribute access.
    const allSnapshots = this._snapshotProvider();
    const listings     = allSnapshots.map((s) => Listing.reconstitute(s));

    // 2. Apply base filters.
    let filtered = listings.filter((l) => this._matchesBaseFilters(l, criteria));

    // 3. Apply attribute filters.
    if (criteria.attributeFilters?.length) {
      filtered = filtered.filter((l) =>
        criteria.attributeFilters!.every((af) => this._matchesAttributeFilter(l, af)),
      );
    }

    // 4. Sort by createdAt DESC (most recent first).
    filtered.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

    // 5. Paginate.
    const total = filtered.length;
    const page  = filtered.slice(offset, offset + limit);

    // 6. Project to read model.
    const items = page.map((l) => this._toResultItem(l));

    return Result.ok<ListingSearchResult>({
      items,
      total,
      limit,
      offset,
    });
  }

  // ─── Base filter matching ─────────────────────────────────────────────

  private _matchesBaseFilters(listing: Listing, criteria: ListingSearchCriteria): boolean {
    if (criteria.gameCode &&
        listing.gameCode.toLowerCase() !== criteria.gameCode.toLowerCase()) {
      return false;
    }
    if (criteria.productType && listing.productType !== criteria.productType) {
      return false;
    }
    if (criteria.sellerId && listing.sellerId !== criteria.sellerId) {
      return false;
    }
    if (criteria.status && listing.status !== criteria.status) {
      return false;
    }
    if (criteria.minPrice !== undefined && listing.price < criteria.minPrice) {
      return false;
    }
    if (criteria.maxPrice !== undefined && listing.price > criteria.maxPrice) {
      return false;
    }
    return true;
  }

  // ─── Attribute filter matching ────────────────────────────────────────

  private _matchesAttributeFilter(listing: Listing, filter: AttributeFilter): boolean {
    const attr = listing.attributes.get(filter.key);

    // Attribute not present on listing → does not match.
    if (!attr) return false;

    const value = attr.rawValue;

    switch (filter.operator) {
      case AttributeFilterOperator.EQ:
        return value === filter.value;

      case AttributeFilterOperator.GT:
        return typeof value === 'number' && value > (filter.value as number);

      case AttributeFilterOperator.GTE:
        return typeof value === 'number' && value >= (filter.value as number);

      case AttributeFilterOperator.LT:
        return typeof value === 'number' && value < (filter.value as number);

      case AttributeFilterOperator.LTE:
        return typeof value === 'number' && value <= (filter.value as number);

      case AttributeFilterOperator.IN:
        return Array.isArray(filter.value) && (filter.value as readonly (string | number)[]).includes(value as string | number);

      case AttributeFilterOperator.CONTAINS:
        return Array.isArray(value) && (value as readonly string[]).includes(filter.value as string);

      default:
        return false;
    }
  }

  // ─── Projection ───────────────────────────────────────────────────────

  private _toResultItem(listing: Listing): ListingSearchResultItem {
    const attributeMap: Record<string, AttributeReadModel> = {};
    for (const attr of listing.attributes.getAll()) {
      attributeMap[attr.key] = {
        type:  attr.type,
        value: attr.rawValue,
      };
    }

    return {
      listingId:    listing.id.value,
      sellerId:     listing.sellerId,
      gameCode:     listing.gameCode,
      productType:  listing.productType,
      title:        listing.title,
      price:        listing.price,
      currency:     listing.currency,
      quantity:     listing.quantity,
      status:       listing.status,
      isTerminal:   listing.isTerminal,
      isPurchasable: listing.status === ListingStatus.ACTIVE,
      attributes:   attributeMap,
      createdAt:    listing.createdAt.toISOString(),
      updatedAt:    listing.updatedAt.toISOString(),
    };
  }
}
