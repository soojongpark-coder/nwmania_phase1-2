import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { SearchListingsRequestDto } from '../dtos/SearchListingsRequest.dto';
import { ListingReadModel, toListingReadModel } from '../dtos/ListingReadModel';

// ─── Response shape ───────────────────────────────────────────────────────────

/**
 * Response payload returned by SearchListingsUseCase on success.
 *
 * `isPartialResult` is true when the current Phase 2 implementation could not
 * apply all requested filters (e.g. gameCode, productType, price range).
 * Clients should treat the result as a best-effort subset and display a
 * "refine your search" prompt. In Phase 3 this flag will always be false.
 */
export interface SearchListingsResponseDto {
  /** Matched listing read models. */
  readonly listings: ListingReadModel[];
  /** Count of listings in this response. */
  readonly total: number;
  /**
   * True when Phase 2 limitations mean some requested filters were not applied.
   * Phase 3 — backed by a real search index — will always return false.
   */
  readonly isPartialResult: boolean;
}

// ─── Use case ─────────────────────────────────────────────────────────────────

/**
 * SearchListingsUseCase — Phase 2 placeholder for multi-dimensional listing search.
 *
 * ─── Phase 2 behaviour ────────────────────────────────────────────────────────
 *
 *   The current implementation uses the existing repository read methods rather
 *   than a dedicated search index. This allows the endpoint and DTO contract to
 *   be established and tested now, while the real search infrastructure is built
 *   in Phase 3.
 *
 *   Filter support matrix (Phase 2):
 *
 *   | Filter      | Supported | Notes                                      |
 *   |-------------|-----------|---------------------------------------------|
 *   | sellerId    | ✅ Yes    | Delegated to repo.findBySellerId()          |
 *   | status      | ✅ Yes    | Applied via repo option when sellerId given |
 *   | limit       | ✅ Yes    | Applied via repo option                     |
 *   | gameCode    | ❌ No     | Phase 3: search index term filter           |
 *   | productType | ❌ No     | Phase 3: search index term filter           |
 *   | minPrice    | ❌ No     | Phase 3: search index range query           |
 *   | maxPrice    | ❌ No     | Phase 3: search index range query           |
 *
 *   When any Phase-3-only filter is present in the request, `isPartialResult`
 *   is set to `true` in the response so clients know the results are incomplete.
 *
 * ─── Phase 3 migration path ──────────────────────────────────────────────────
 *
 *   1. Introduce an `IListingSearchPort` interface in the Listing domain.
 *   2. Implement it with an Elasticsearch/OpenSearch adapter.
 *   3. Inject the adapter here instead of the repository.
 *   4. All filter fields in `SearchListingsRequestDto` will map directly to
 *      index query clauses — the DTO contract is intentionally stable.
 *   5. Set `isPartialResult: false` unconditionally once the adapter is live.
 *
 * ─── Read-only contract ───────────────────────────────────────────────────────
 *
 *   No side effects — no state mutations, no domain events, no repository writes.
 *
 * ─── No Trade integration ─────────────────────────────────────────────────────
 *
 *   Search results contain only Listing domain data. A future "marketplace feed"
 *   aggregation might enrich results with buyer activity metrics, but that
 *   belongs to a dedicated read-model service, not this use case.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   Never fails for expected conditions — returns an empty list when no
 *   listings match or the filter combination is unsupported in Phase 2.
 *   DatabaseException (500) — repository failure (bubbles, not wrapped).
 *
 * @example
 * // Phase 2 — seller filter works:
 * const result = await searchListingsUseCase.execute({
 *   sellerId: 'usr_abc',
 *   status:   ListingStatus.ACTIVE,
 *   limit:    20,
 * });
 * // result.value.isPartialResult === false (no Phase-3-only filters used)
 *
 * // Phase 2 — gameCode filter present → partial result flag set:
 * const result = await searchListingsUseCase.execute({ gameCode: 'BDO', limit: 20 });
 * // result.value.listings === []
 * // result.value.isPartialResult === true
 */
export class SearchListingsUseCase
  implements IUseCase<SearchListingsRequestDto, SearchListingsResponseDto>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: SearchListingsRequestDto,
  ): Promise<Result<SearchListingsResponseDto>> {
    // ─── Determine which filters are Phase-3-only ────────────────────────────
    //
    // If any filter that requires the search index is present in the request,
    // we cannot produce a complete result set with Phase 2 infrastructure.
    // Flag the response so clients can inform users.
    const hasPhase3Filter =
      request.gameCode    !== undefined ||
      request.productType !== undefined ||
      request.minPrice    !== undefined ||
      request.maxPrice    !== undefined;

    // ─── Phase 2 fast path: sellerId filter is supported ────────────────────
    //
    // When a sellerId is provided, delegate to the repository's findBySellerId()
    // which supports optional status and limit options. This covers the common
    // seller-management use case without a search index.
    if (request.sellerId !== undefined) {
      const listings = await this._listingRepo.findBySellerId(request.sellerId, {
        status: request.status,
        limit:  request.limit,
      });

      const models = listings.map(toListingReadModel);

      // Apply in-memory post-filters for any Phase-3-only fields that were
      // requested alongside sellerId. This is best-effort and explicitly flagged.
      // TODO (Phase 3): remove this block when the search adapter is live.
      const filtered = this._applyPhase2PostFilters(models, request);

      return Result.ok({
        listings:        filtered,
        total:           filtered.length,
        isPartialResult: hasPhase3Filter,
      });
    }

    // ─── Phase 2 stub: no sellerId — search index required ──────────────────
    //
    // Without a sellerId we cannot apply any meaningful filter with the current
    // repository interface. Return an empty result and signal the partial flag.
    //
    // TODO (Phase 3): replace with IListingSearchPort.search(request).
    return Result.ok({
      listings:        [],
      total:           0,
      isPartialResult: true,
    });
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  /**
   * Apply Phase-3-only filters in-memory on top of a seller-scoped result set.
   *
   * This is intentionally labelled as a best-effort approximation — it works
   * only because the result set is already small (one seller's listings).
   * Do NOT call this on large unbounded result sets.
   *
   * Phase 3: delete this method and route the full request to the search index.
   */
  private _applyPhase2PostFilters(
    models: ListingReadModel[],
    request: SearchListingsRequestDto,
  ): ListingReadModel[] {
    let result = models;

    if (request.gameCode !== undefined) {
      result = result.filter(
        (m) => m.gameCode.toLowerCase() === request.gameCode!.toLowerCase(),
      );
    }

    if (request.productType !== undefined) {
      result = result.filter((m) => m.productType === request.productType);
    }

    if (request.minPrice !== undefined) {
      result = result.filter((m) => m.price >= request.minPrice!);
    }

    if (request.maxPrice !== undefined) {
      result = result.filter((m) => m.price <= request.maxPrice!);
    }

    return result;
  }
}
