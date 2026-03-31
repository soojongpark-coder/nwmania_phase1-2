import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { NotFoundException }  from '../../../../shared/domain/exceptions/ApplicationException';
import { ListingId }          from '../../domain/value-objects/ListingId.vo';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { GetListingByIdRequestDto } from '../dtos/GetListingByIdRequest.dto';
import { ListingReadModel, toListingReadModel } from '../dtos/ListingReadModel';

/**
 * GetListingByIdUseCase — fetches a single Listing by its UUID and returns a
 * read-only view of its current state.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Parse the validated `listingId` string into a typed `ListingId` VO.
 *   2. Load the Listing aggregate from the repository.
 *   3. Map the aggregate to a `ListingReadModel` DTO and return it.
 *
 * ─── Read-only contract ───────────────────────────────────────────────────────
 *
 *   This use case produces NO side effects:
 *     - No state mutations on the aggregate.
 *     - No domain events raised or pulled.
 *     - No writes to the repository.
 *
 *   The `ListingReadModel` it returns carries pre-computed convenience flags
 *   (`isTerminal`, `isPurchasable`) so clients do not need to re-implement
 *   status-classification logic.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not verify caller ownership or apply read-level authorisation.
 *     (Future: restrict DRAFT visibility to the owning seller via auth middleware.)
 *   - Does not enrich the listing with Trade or Wallet data.
 *     (Future: a BuyerListingDetailView query could join trade history, but that
 *     belongs to a separate read model, not this use case.)
 *   - Does not implement pagination — single-entity fetch by ID.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)  — no listing exists with the given ID.
 *   DatabaseException (500)  — repository failure (bubbles, not wrapped).
 *
 * @example
 * const result = await getListingByIdUseCase.execute({
 *   listingId: '550e8400-e29b-41d4-a716-446655440000',
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 *
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class GetListingByIdUseCase
  implements IUseCase<GetListingByIdRequestDto, ListingReadModel>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: GetListingByIdRequestDto,
  ): Promise<Result<ListingReadModel>> {
    // ─── Parse string → typed value object ──────────────────────────────────
    //
    // GetListingByIdRequestSchema guarantees the string is a valid UUID before
    // the use case is called, so ListingId.from() will not throw here for
    // structural reasons.
    const listingId = ListingId.from(request.listingId);

    // ─── Load from repository ────────────────────────────────────────────────
    const listing = await this._listingRepo.findById(listingId);

    if (!listing) {
      return Result.fail(new NotFoundException('Listing', request.listingId));
    }

    // ─── Map and return ──────────────────────────────────────────────────────
    return Result.ok(toListingReadModel(listing));
  }
}
