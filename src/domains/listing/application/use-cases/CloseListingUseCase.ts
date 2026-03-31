import { IUseCase }          from '../../../../shared/application/interfaces/IUseCase';
import { Result }             from '../../../../shared/domain/result/Result';
import { RequestContext }     from '../../../../infrastructure/context/RequestContext';
import { NotFoundException }  from '../../../../shared/domain/exceptions/ApplicationException';
import { DomainException }    from '../../../../shared/domain/exceptions/DomainException';
import { ListingId }          from '../../domain/value-objects/ListingId.vo';
import { InvalidListingTransitionException } from '../../domain/exceptions/ListingExceptions';
import { IListingRepository } from '../../domain/repository/IListingRepository';
import { CloseListingRequestDto }  from '../dtos/CloseListingRequest.dto';
import {
  CloseListingResponseDto,
  toCloseListingResponseDto,
} from '../dtos/CloseListingResponse.dto';

/**
 * CloseListingUseCase — permanently closes a Listing, preventing any further
 * trading activity against it.
 *
 * ─── What this use case does ──────────────────────────────────────────────────
 *
 *   1. Load the Listing aggregate by identity.
 *   2. Guard against closing a listing that is already CLOSED.
 *   3. Delegate the state transition to `listing.close(reason, correlationId)`.
 *      The domain validates the reason and raises a `ListingClosed` event.
 *   4. Persist the updated aggregate.
 *   5. Drain domain events for the caller to dispatch.
 *   6. Return a minimal confirmation DTO.
 *
 * ─── Supported source statuses ────────────────────────────────────────────────
 *
 *   DRAFT      → CLOSED  (seller discards an unpublished listing)
 *   ACTIVE     → CLOSED  (seller removes a live listing)
 *   SOLD_OUT   → CLOSED  (seller retires a depleted listing)
 *   SUSPENDED  → CLOSED  (admin closes a suspended listing)
 *
 *   All non-terminal statuses are accepted — the domain's transition table
 *   is the single source of truth. Restricting to ACTIVE-only would prevent
 *   legitimate workflows such as discarding drafts or retiring sold-out stock.
 *
 * ─── "Prevent further trading usage" ─────────────────────────────────────────
 *
 *   CLOSED is the only terminal status in the Listing domain. Once closed:
 *     - No further status transitions are possible (the domain's transition
 *       table has an empty outgoing set for CLOSED).
 *     - Purchase flows must check listing.status === ACTIVE before
 *       calling decreaseQuantity() — a CLOSED listing will throw
 *       ListingNotActiveForPurchaseException, blocking the purchase.
 *     - The ListingClosed event signals downstream search-index and
 *       audit consumers to remove/archive the listing immediately.
 *
 * ─── What this use case does NOT do ──────────────────────────────────────────
 *
 *   - Does not cancel active trades that reference this listing.
 *     (Future: publish ListingClosed event; Trade domain subscriber handles
 *      cascading cancellations.)
 *   - Does not release wallet reservations tied to this listing.
 *     (Same event-driven cascade approach in Phase 3.)
 *   - Does not verify caller ownership — handled by auth middleware (Phase 3).
 *   - Does not cross domain boundaries directly.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)                  — listing does not exist.
 *   InvalidListingTransitionException (422)  — listing is already CLOSED.
 *   DomainInvariantException (422)           — reason is empty or too long.
 *   DatabaseException (500)                  — repository failure (bubbles).
 *
 * @example
 * const result = await closeListingUseCase.execute({
 *   listingId: '550e8400-e29b-41d4-a716-446655440000',
 *   reason:    'Seller retired the item.',
 * });
 *
 * if (result.isFailure) {
 *   const err = result.error;
 *   return res.status(err.httpStatus).json(ApiResponse.fromError(err));
 * }
 *
 * // result.value: { listingId, status: 'CLOSED', closedAt: '...' }
 * res.status(200).json(ApiResponse.ok(result.value));
 */
export class CloseListingUseCase
  implements IUseCase<CloseListingRequestDto, CloseListingResponseDto>
{
  constructor(private readonly _listingRepo: IListingRepository) {}

  async execute(
    request: CloseListingRequestDto,
  ): Promise<Result<CloseListingResponseDto>> {
    // ─── 1. Load the aggregate ──────────────────────────────────────────────
    const listingId = ListingId.from(request.listingId);
    const listing   = await this._listingRepo.findById(listingId);

    if (!listing) {
      return Result.fail(new NotFoundException('Listing', request.listingId));
    }

    // ─── 2. Terminal guard — already CLOSED ─────────────────────────────────
    //
    // CLOSED is terminal: no further transitions are permitted.
    // We surface this as a typed Result.fail() rather than letting the domain
    // throw an unhandled exception, so the controller receives a consistent
    // 422 response with a clear code instead of a 500.
    //
    // `listing.isTerminal` === true only when status === CLOSED (the only
    // terminal status in the Listing state machine).
    if (listing.isTerminal) {
      return Result.fail(
        new InvalidListingTransitionException(
          listing.id.value,
          listing.status,
          listing.status, // from === to makes the message self-explanatory
        ),
      );
    }

    // ─── 3. Execute the domain transition ───────────────────────────────────
    //
    // `listing.close()` validates reason (non-empty, ≤ 500 chars), records
    // `closedFromStatus`, mutates status → CLOSED, updates `updatedAt`, and
    // queues the `ListingClosed` domain event.
    //
    // DomainInvariantException (invalid reason) is caught and wrapped in
    // Result.fail() so the controller receives a typed 422, not a 500.
    const correlationId = RequestContext.getCorrelationId();

    try {
      listing.close(request.reason, correlationId);
    } catch (err) {
      if (err instanceof DomainException) {
        return Result.fail(err);
      }
      throw err;
    }

    // ─── 4. Persist ─────────────────────────────────────────────────────────
    await this._listingRepo.save(listing);

    // ─── 5. Pull domain events ───────────────────────────────────────────────
    //
    // Drained here; dispatched by the caller after the HTTP response is committed.
    // Downstream subscribers (search index, audit log) rely on `ListingClosed`
    // to remove the listing from results and prevent new trades against it.
    const _domainEvents = listing.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars
    // TODO (Phase 2): await this._eventBus.publishAll(_domainEvents);

    // ─── 6. Return ───────────────────────────────────────────────────────────
    return Result.ok(toCloseListingResponseDto(listing));
  }
}
