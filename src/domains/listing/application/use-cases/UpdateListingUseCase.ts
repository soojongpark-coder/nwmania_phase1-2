import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { RequestContext }     from '../../../../infrastructure/context/RequestContext';
import { NotFoundException }  from '../../../../shared/domain/exceptions/ApplicationException';
import { DomainException }    from '../../../../shared/domain/exceptions/DomainException';
import { ListingId }          from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }      from '../../domain/enums/ListingStatus.enum';
import { ListingNotEditableException } from '../../domain/exceptions/ListingExceptions';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { UpdateListingRequestDto }  from '../dtos/UpdateListingRequest.dto';
import {
  UpdateListingResponseDto,
  toUpdateListingResponseDto,
} from '../dtos/UpdateListingResponse.dto';

/**
 * UpdateListingUseCase — applies seller-initiated field edits to an existing
 * Listing aggregate.
 *
 * ─── Supported mutations ──────────────────────────────────────────────────────
 *
 *   - `title`    → listing.updateTitle(newTitle, correlationId)
 *   - `price`    → listing.updatePrice(newPrice, correlationId)
 *   - `quantity` → listing.updateQuantity(newQuantity, correlationId)
 *
 *   Fields are applied only when present in the request (partial update / PATCH
 *   semantics). Each field change is applied independently — if two fields are
 *   provided, both domain methods are called, and two events are raised.
 *
 * ─── Status guard ─────────────────────────────────────────────────────────────
 *
 *   Only DRAFT and ACTIVE listings accept field edits. The guard is enforced
 *   at two levels:
 *
 *   1. Use case pre-check (this class): an explicit check before calling any
 *      domain method. CLOSED and SOLD_OUT listings fail immediately with a
 *      descriptive `ListingNotEditableException` wrapped in Result.fail(),
 *      preventing a partial-update scenario where some fields succeed and
 *      then a later field throws.
 *
 *   2. Domain methods (Listing entity): `updateTitle`, `updatePrice`, and
 *      `updateQuantity` all independently guard on `EDITABLE_LISTING_STATUSES`.
 *      This is a defence-in-depth layer — it catches edge cases where the use
 *      case guard is bypassed (e.g. test code calling domain methods directly).
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not update `gameCode`, `productType`, or `currency` — these fields
 *     are immutable after creation. Introduce a dedicated admin use case if
 *     reclassification is ever required.
 *   - Does not verify that the caller is the listing's owner. Ownership
 *     enforcement must be added by auth middleware (Phase 3).
 *   - Does not cross domain boundaries — no Trade, Wallet, or Payment logic.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)           — listing does not exist.
 *   ListingNotEditableException (422) — listing is CLOSED, SOLD_OUT, or SUSPENDED.
 *   DomainInvariantException (422)    — a field value violates domain validation.
 *   DatabaseException (500)           — repository failure (bubbles, not wrapped).
 *
 * @example
 * // Update price only:
 * const result = await updateListingUseCase.execute({
 *   listingId: '550e8400-e29b-41d4-a716-446655440000',
 *   price:     45_000,
 * });
 *
 * // Update title and quantity together:
 * const result = await updateListingUseCase.execute({
 *   listingId: '550e8400-...',
 *   title:     'Kzarka Longsword +15 TRI',
 *   quantity:  2,
 * });
 *
 * if (result.isFailure) {
 *   const err = result.error;
 *   return res.status(err.httpStatus).json(ApiResponse.fromError(err));
 * }
 *
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class UpdateListingUseCase
  implements IUseCase<UpdateListingRequestDto, UpdateListingResponseDto>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: UpdateListingRequestDto,
  ): Promise<Result<UpdateListingResponseDto>> {
    // ─── 1. Load the aggregate ──────────────────────────────────────────────
    const listingId = ListingId.from(request.listingId);
    const listing   = await this._listingRepo.findById(listingId);

    if (!listing) {
      return Result.fail(new NotFoundException('Listing', request.listingId));
    }

    // ─── 2. Status guard — CLOSED and SOLD_OUT block all edits ─────────────
    //
    // The check intentionally mirrors the domain's EDITABLE_LISTING_STATUSES
    // set {DRAFT, ACTIVE}. Rejecting non-editable listings here — before any
    // domain method is called — prevents partial mutations and surfaces a
    // consistent error regardless of which fields were requested.
    //
    // Why not use `listing.isTerminal`?
    //   isTerminal only covers CLOSED. SOLD_OUT is non-terminal but also
    //   non-editable, so we must check it explicitly.
    if (
      listing.status === ListingStatus.CLOSED   ||
      listing.status === ListingStatus.SOLD_OUT  ||
      listing.status === ListingStatus.SUSPENDED
    ) {
      // ListingNotEditableException is a DomainException (httpStatus 422).
      // Wrap it in Result.fail() so the controller receives a typed failure,
      // not an unhandled exception forwarded to the global error handler.
      return Result.fail(new ListingNotEditableException(listing.id.value, listing.status));
    }

    // ─── 3. Apply field mutations via domain methods ─────────────────────────
    //
    // Each field is applied only when present in the request (partial update).
    // Domain methods guard internally as well — this try/catch is a safety net
    // for unexpected domain invariant violations (e.g. malformed data that
    // passed schema validation but fails domain rules).
    const correlationId = RequestContext.getCorrelationId();

    try {
      if (request.title !== undefined) {
        listing.updateTitle(request.title, correlationId);
      }

      if (request.price !== undefined) {
        listing.updatePrice(request.price, correlationId);
      }

      if (request.quantity !== undefined) {
        listing.updateQuantity(request.quantity, correlationId);
      }
    } catch (err) {
      if (err instanceof DomainException) {
        // Wrap domain exceptions in Result so the controller gets a typed value.
        return Result.fail(err);
      }
      // Re-throw bugs and infrastructure failures — do not swallow them.
      throw err;
    }

    // ─── 4. Persist ─────────────────────────────────────────────────────────
    //
    // save() enforces optimistic concurrency — if another request modified this
    // listing between load and save, ConcurrencyConflictException is thrown and
    // bubbles to the global error handler. The caller should retry.
    await this._listingRepo.save(listing);

    // ─── 5. Pull domain events ───────────────────────────────────────────────
    //
    // Collected events depend on which fields were updated:
    //   title    → ListingTitleUpdated
    //   price    → ListingPriceUpdated
    //   quantity → ListingQuantityUpdated
    //
    // Drained here; dispatched by the caller after the response is committed.
    const _domainEvents = listing.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
    // TODO (Phase 2): await this._eventBus.publishAll(_domainEvents);

    // ─── 6. Return ───────────────────────────────────────────────────────────
    return Result.ok(toUpdateListingResponseDto(listing));
  }
}
