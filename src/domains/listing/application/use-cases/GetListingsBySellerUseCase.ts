import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { GetListingsBySellerRequestDto } from '../dtos/GetListingsBySellerRequest.dto';
import { ListingReadModel, toListingReadModel } from '../dtos/ListingReadModel';

// ─── Response shape ───────────────────────────────────────────────────────────

/**
 * Response payload returned by GetListingsBySellerUseCase on success.
 *
 * `total` reflects the count AFTER the optional status filter and limit are
 * applied — it is the count of what was actually returned, not the total number
 * of listings this seller has ever created. Phase 3 pagination will introduce a
 * separate `totalUnfiltered` field for UI display.
 */
export interface GetListingsBySellerResponseDto {
  /** Ordered list of listing read models (most recent first). */
  readonly listings: ListingReadModel[];
  /** Number of listings in this response. */
  readonly total: number;
}

// ─── Use case ─────────────────────────────────────────────────────────────────

/**
 * GetListingsBySellerUseCase — returns all listings owned by a given seller,
 * with optional status filtering and a result count cap.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Delegate to `repo.findBySellerId(sellerId, { status?, limit? })`.
 *   2. Map each Listing aggregate to a `ListingReadModel`.
 *   3. Return the list and a total count.
 *
 * ─── Ordering ─────────────────────────────────────────────────────────────────
 *
 *   Results are ordered by `createdAt` descending (most recent first),
 *   enforced by the repository implementation.
 *
 * ─── Read-only contract ───────────────────────────────────────────────────────
 *
 *   No side effects — no state mutations, no domain events, no repository writes.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not verify that the requested `sellerId` exists as a platform user.
 *     Returns an empty list when the seller has no listings.
 *   - Does not cross domain boundaries — no Trade, Wallet, or Payment data
 *     is included in the response.
 *   - Does not implement cursor-based pagination (Phase 3).
 *   - Does not filter by gameCode or productType — use SearchListingsUseCase
 *     for multi-dimensional filtering.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   Never fails for expected business conditions — an empty list is returned
 *   when the seller has no matching listings.
 *   DatabaseException (500) — repository failure (bubbles, not wrapped).
 *
 * @example
 * // All listings for a seller:
 * const result = await getListingsBySellerUseCase.execute({ sellerId: 'usr_abc' });
 *
 * // Only ACTIVE listings, capped at 10:
 * const result = await getListingsBySellerUseCase.execute({
 *   sellerId: 'usr_abc',
 *   status:   ListingStatus.ACTIVE,
 *   limit:    10,
 * });
 *
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class GetListingsBySellerUseCase
  implements IUseCase<GetListingsBySellerRequestDto, GetListingsBySellerResponseDto>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: GetListingsBySellerRequestDto,
  ): Promise<Result<GetListingsBySellerResponseDto>> {
    // ─── Fetch from repository ───────────────────────────────────────────────
    //
    // Repository handles ordering (createdAt DESC) and optional status/limit
    // filtering. Returns an empty array — never undefined — when no matches exist.
    const listings = await this._listingRepo.findBySellerId(request.sellerId, {
      status: request.status,
      limit:  request.limit,
    });

    // ─── Map and return ──────────────────────────────────────────────────────
    const models = listings.map(toListingReadModel);

    return Result.ok({ listings: models, total: models.length });
  }
}
