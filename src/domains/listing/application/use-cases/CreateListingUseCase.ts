import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { RequestContext }     from '../../../../infrastructure/context/RequestContext';
import { Listing }            from '../../domain/entities/Listing.entity';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { CreateListingRequestDto }  from '../dtos/CreateListingRequest.dto';
import {
  CreateListingResponseDto,
  toCreateListingResponseDto,
} from '../dtos/CreateListingResponse.dto';

/**
 * CreateListingUseCase — orchestrates the creation and immediate activation
 * of a new Listing in the Listing bounded context.
 *
 * ─── Responsibilities ─────────────────────────────────────────────────────────
 *
 *   1. Delegate aggregate construction to `Listing.create()` (status → DRAFT).
 *   2. Immediately publish the listing via `listing.publish()` (status → ACTIVE).
 *      The schema layer guarantees `price > 0` and `quantity > 0`, so publish()
 *      will never throw in this use case under valid input.
 *   3. Persist the aggregate via the repository.
 *   4. Pull domain events (ListingCreated + ListingPublished) and hand them to
 *      the caller so they can be dispatched to the event bus after the response
 *      is built — events must never be published if save() throws.
 *   5. Return a typed Result — never throw for expected business failures.
 *
 * ─── Why DRAFT → ACTIVE in a single operation? ───────────────────────────────
 *
 *   The platform's initial product flow requires listings to be live
 *   immediately on creation (no seller-side draft management UI in Phase 2).
 *   The two-step `create() → publish()` path is intentional: it keeps the
 *   domain model honest (the state machine is always exercised) while the use
 *   case drives the intended starting state.
 *
 *   If a future flow needs drafts (e.g. seller saves and reviews before
 *   publishing), introduce a separate `CreateDraftListingUseCase` that omits
 *   the publish step, or a `PublishListingUseCase` for the explicit publish
 *   action. Do NOT add a flag to this use case.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not verify that the seller is an existing platform user.
 *     (Future: inject ISellerReadPort and check eligibility before creating.)
 *   - Does not enforce a maximum active listing count per seller.
 *     (Future: inject a policy service for seller limits.)
 *   - Does not call Risk for a pre-listing check.
 *   - Does not send notifications.
 *   - Does not touch the Trade, Wallet, or Payment domains.
 *
 *   These will be added as explicit integration ports in later phases without
 *   changing this use case's signature.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   DomainInvariantException (422) — input fails aggregate validation
 *                                    (should not happen if schema layer is used).
 *   DatabaseException (500)        — repository failure (bubbles, not wrapped).
 *
 * @example
 * // In a controller:
 * const result = await createListingUseCase.execute({
 *   sellerId:    'usr_abc',
 *   gameCode:    'BDO',
 *   productType: ProductType.GAME_ITEM,
 *   title:       'Sharp Kzarka Longsword +15',
 *   price:       50000,
 *   currency:    'KRW',
 *   quantity:    1,
 * });
 *
 * if (result.isFailure) {
 *   const err = result.error;
 *   return res.status(err.httpStatus).json(ApiResponse.fromError(err));
 * }
 *
 * res.status(201).json(ApiResponse.ok(result.value));
 */
export class CreateListingUseCase
  implements IUseCase<CreateListingRequestDto, CreateListingResponseDto>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: CreateListingRequestDto,
  ): Promise<Result<CreateListingResponseDto>> {
    // ─── Correlation ID ─────────────────────────────────────────────────────
    //
    // Links every domain event raised in this operation to the originating HTTP
    // request across the log stream. Falls back to 'no-context' when called
    // outside a request (e.g. integration tests, background jobs).
    const correlationId = RequestContext.getCorrelationId();

    // ─── Step 1: construct the aggregate (DRAFT) ─────────────────────────────
    //
    // Listing.create() validates all fields and raises ListingCreated.
    // The aggregate enters DRAFT state at this point.
    const listing = Listing.create({
      sellerId:      request.sellerId,
      gameCode:      request.gameCode,
      productType:   request.productType,
      title:         request.title,
      price:         request.price,
      currency:      request.currency,
      quantity:      request.quantity,
      correlationId,
    });

    // ─── Step 2: publish immediately (DRAFT → ACTIVE) ───────────────────────
    //
    // The schema layer enforces `price > 0` and `quantity > 0`, which are
    // the only preconditions publish() checks. Under valid DTO input this
    // call will never throw ListingPublishWithZeroQuantityException.
    //
    // ListingPublished domain event is queued on the aggregate here.
    listing.publish(correlationId);

    // ─── Step 3: persist ─────────────────────────────────────────────────────
    //
    // Infrastructure exceptions (DatabaseException) bubble up to the global
    // error handler — we do not wrap them in a Result.
    await this._listingRepo.save(listing);

    // ─── Step 4: pull domain events ──────────────────────────────────────────
    //
    // Events collected: ListingCreated (from create()) + ListingPublished (from
    // publish()). They are drained here and must be dispatched by the caller
    // AFTER the response is sent to guarantee events are never published when
    // save() fails.
    //
    // Phase 2 note: events are currently discarded (logged at most). Once the
    // event bus is introduced, replace the stub line below with:
    //   await this._eventBus.publishAll(domainEvents);
    const _domainEvents = listing.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
    // TODO (Phase 2): await this._eventBus.publishAll(_domainEvents);

    // ─── Step 5: return ──────────────────────────────────────────────────────
    return Result.ok(toCreateListingResponseDto(listing));
  }
}
