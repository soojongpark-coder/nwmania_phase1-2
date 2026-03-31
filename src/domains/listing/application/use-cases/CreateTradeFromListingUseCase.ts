import { IUseCase }            from '../../../../shared/application/interfaces/IUseCase';
import { Result }               from '../../../../shared/domain/result/Result';
import {
  NotFoundException,
  ConflictException,
}                               from '../../../../shared/domain/exceptions/ApplicationException';
import { RequestContext }       from '../../../../infrastructure/context/RequestContext';
import { ListingId }            from '../../domain/value-objects/ListingId.vo';
import { ListingStatus }        from '../../domain/enums/ListingStatus.enum';
import { IListingRepository }   from '../../domain/repository/IListingRepository';
import { ListingNotActiveForPurchaseException } from '../../domain/exceptions/ListingExceptions';
import { ListingQuantityPolicy }   from '../services/ListingQuantityPolicy';
import { Trade }                   from '../../../trade/domain/entities/Trade.entity';
import { ITradeRepository }        from '../../../trade/domain/repository/ITradeRepository';
import { TradeExpirationPolicy }   from '../../../trade/application/services/TradeExpirationPolicy';
import { CreateTradeFromListingRequestDto }  from '../dtos/CreateTradeFromListingRequest.dto';
import {
  CreateTradeFromListingResponseDto,
  toCreateTradeFromListingResponseDto,
}                               from '../dtos/CreateTradeFromListingResponse.dto';

/**
 * CreateTradeFromListingUseCase — cross-domain orchestrator that converts a
 * buyer's purchase intent into a new PENDING Trade and atomically decrements
 * the Listing's available inventory.
 *
 * ─── Domain boundary contract ─────────────────────────────────────────────────
 *
 *   Coordination between bounded contexts is the explicit responsibility of
 *   the application layer; neither domain may reach into the other's internals.
 *
 *   Listing domain: `ListingQuantityPolicy.decrementQuantity()` is the only
 *     entry point. The Listing aggregate has NO knowledge of Trade state,
 *     tradeId, or TradeType.
 *
 *   Trade domain: only `Trade.create()` is called. The Trade aggregate has NO
 *     knowledge of listingId, listing quantity, or listing status.
 *
 * ─── Flow ─────────────────────────────────────────────────────────────────────
 *
 *   1. Load Listing for pre-validation       → NotFoundException (404) if absent.
 *   2. Pre-check: listing is ACTIVE          → ListingNotActiveForPurchaseException (422).
 *   3. Pre-check: buyer ≠ listing's seller   → ConflictException (409).
 *   4. Pre-check: no active trade between buyer and seller
 *                                            → ConflictException (409) if duplicate.
 *   5. Create Trade aggregate (PENDING).
 *   6. Atomically decrement listing quantity via ListingQuantityPolicy.
 *      Re-validates ACTIVE + quantity on every attempt; retries on conflict.
 *      Auto-transitions listing → SOLD_OUT when quantity reaches zero.
 *   7. Persist trade (tradeRepo.save).
 *   8. Pull domain events from both aggregates.
 *   9. Return response DTO.
 *
 * ─── Save ordering & partial-failure note ────────────────────────────────────
 *
 *   The policy saves the listing (step 6) before the trade is saved (step 7).
 *   Listing-first ordering is correct semantically: decrementing stock
 *   "reserves" the unit before the trade formalises the transaction.
 *
 *   If `tradeRepo.save` throws after the listing is saved, a stock decrement
 *   exists without a corresponding trade. A Phase 3 outbox / saga will
 *   compensate this scenario.
 *
 * ─── Concurrent purchase safety ───────────────────────────────────────────────
 *
 *   Step 6 delegates to `ListingQuantityPolicy`, which wraps the
 *   load → decrease → save cycle with optimistic-concurrency retry logic
 *   (up to `ListingQuantityPolicy.MAX_RETRIES` attempts). This prevents
 *   overselling without requiring a pessimistic lock.
 *
 * ─── Error surface ────────────────────────────────────────────────────────────
 *
 *   NotFoundException (404)                    — listing not found.
 *   ListingNotActiveForPurchaseException (422)  — listing is not ACTIVE.
 *   InsufficientListingQuantityException (422)  — requested qty > available stock.
 *   ConflictException (409)                    — buyer is the seller, or an
 *                                               active trade already exists.
 *   ConcurrencyConflictException (409)         — retries exhausted (very high
 *                                               contention); buyer should retry.
 *   DomainException (422)                      — other domain invariant violation.
 *   DatabaseException (500)                    — repository failure (bubbles).
 *
 * @example
 * const result = await createTradeFromListingUseCase.execute({
 *   listingId: '550e8400-e29b-41d4-a716-446655440000',
 *   buyerId:   'usr_buyer',
 *   quantity:  2,
 *   tradeType: TradeType.ITEM_FOR_CASH,
 * });
 *
 * if (result.isFailure) {
 *   return res.status(result.error.httpStatus).json(ApiResponse.fromError(result.error));
 * }
 *
 * // result.value.tradeState    === TradeState.PENDING
 * // result.value.listingStatus === ListingStatus.ACTIVE | SOLD_OUT
 * res.status(201).json(ApiResponse.ok(result.value));
 */
export class CreateTradeFromListingUseCase
  implements IUseCase<CreateTradeFromListingRequestDto, CreateTradeFromListingResponseDto>
{
  constructor(
    private readonly _listingRepo:        IListingRepository,
    private readonly _tradeRepo:          ITradeRepository,
    private readonly _quantityPolicy:     ListingQuantityPolicy,
    private readonly _expirationPolicy:   TradeExpirationPolicy = new TradeExpirationPolicy(),
  ) {}

  async execute(
    request: CreateTradeFromListingRequestDto,
  ): Promise<Result<CreateTradeFromListingResponseDto>> {
    // ─── Step 1: Load listing for pre-validation ──────────────────────────────
    //
    // Loaded here solely for the pre-checks in steps 2–4. The policy reloads
    // independently in step 6 to guarantee it operates on the freshest state.
    const listingId = ListingId.from(request.listingId);
    const listing   = await this._listingRepo.findById(listingId);

    if (!listing) {
      return Result.fail(new NotFoundException('Listing', request.listingId));
    }

    // ─── Step 2: Pre-check — listing must be ACTIVE ───────────────────────────
    //
    // Early exit before doing any Trade work. The policy also re-validates
    // ACTIVE on each attempt (defence-in-depth).
    if (listing.status !== ListingStatus.ACTIVE) {
      return Result.fail(
        new ListingNotActiveForPurchaseException(listing.id.value, listing.status),
      );
    }

    // ─── Step 3: Pre-check — buyer ≠ seller ───────────────────────────────────
    //
    // Requires listing.sellerId, so must happen after the listing is loaded.
    if (request.buyerId === listing.sellerId) {
      return Result.fail(
        new ConflictException(
          'Trade',
          `buyer and seller cannot be the same user "${request.buyerId}"`,
        ),
      );
    }

    // ─── Step 4: Pre-check — no active trade between buyer and seller ──────────
    //
    // Phase 2 policy: one concurrent trade per buyer–seller pair.
    // Mirrors the guard in CreateTradeUseCase.
    const activeTrades  = await this._tradeRepo.findActiveByUserId(request.buyerId);
    const duplicatePair = activeTrades.some(
      (t) =>
        (t.buyerId === request.buyerId  && t.sellerId === listing.sellerId) ||
        (t.buyerId === listing.sellerId && t.sellerId === request.buyerId),
    );

    if (duplicatePair) {
      return Result.fail(
        new ConflictException('Trade', `${request.buyerId}:${listing.sellerId}`),
      );
    }

    const correlationId = RequestContext.getCorrelationId();

    // ─── Step 5: Create Trade aggregate ───────────────────────────────────────
    //
    // Trade.create() starts in PENDING state. The Trade has NO knowledge of
    // the Listing — only buyerId, sellerId, tradeType, and expiresAt are passed.
    // buyerId ≠ sellerId is guaranteed by step 3.
    //
    // expiresAt is computed by the TradeExpirationPolicy so the expiry job knows
    // when to cancel the trade if payment is not completed in time.
    const trade = Trade.create({
      buyerId:       request.buyerId,
      sellerId:      listing.sellerId,
      type:          request.tradeType,
      correlationId,
      expiresAt:     this._expirationPolicy.computeExpiresAt(new Date()),
    });

    // ─── Step 6: Atomically decrement listing quantity ─────────────────────────
    //
    // Delegates to ListingQuantityPolicy, which wraps the load–decrease–save
    // cycle with optimistic-concurrency retry (up to MAX_RETRIES).
    //
    // The Listing has NO knowledge of the Trade.
    // The returned aggregate is already persisted. Domain events are pending.
    const decrementResult = await this._quantityPolicy.decrementQuantity(
      listingId,
      request.quantity,
      correlationId,
    );

    if (decrementResult.isFailure) {
      return Result.fail(decrementResult.error);
    }

    const updatedListing = decrementResult.value;

    // ─── Step 7: Persist trade ─────────────────────────────────────────────────
    //
    // Listing-first ordering: listing is already saved (step 6).
    // If this throws, stock was decremented without a trade.
    // Phase 3 outbox / saga will compensate this partial failure.
    await this._tradeRepo.save(trade);

    // ─── Step 8: Pull domain events ─────────────────────────────────────────────
    //
    // Pull after all persists succeed to ensure events are never dispatched
    // if any save throws.
    // TODO (Phase 2): await eventBus.publishAll([...tradeEvents, ...listingEvents]);
    const _tradeEvents   = trade.pullDomainEvents();         // eslint-disable-line @typescript-eslint/no-unused-vars
    const _listingEvents = updatedListing.pullDomainEvents(); // eslint-disable-line @typescript-eslint/no-unused-vars

    // ─── Step 9: Return ───────────────────────────────────────────────────────
    return Result.ok(
      toCreateTradeFromListingResponseDto(trade, updatedListing, request.quantity),
    );
  }
}
