import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { ProductType }   from '../../domain/enums/ProductType.enum';
import { Listing }       from '../../domain/entities/Listing.entity';

/**
 * Response DTO returned by the UpdateListingUseCase on success.
 *
 * Returns the full current state of the listing after the update has been
 * applied and persisted. Clients should treat this as the authoritative
 * snapshot and refresh any locally cached listing with these values.
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - Only scalar, serialisable values — no domain entities or value objects.
 *   - Timestamps are ISO 8601 strings for unambiguous JSON serialisation.
 *   - `updatedAt` is included (unlike CreateListingResponseDto) because the
 *     primary value for the caller is confirming that the mutation occurred
 *     and seeing the exact timestamp it was applied.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `version` — optimistic concurrency detail; not a client concern.
 *   - Domain events — dispatched internally; never surfaced in the response.
 */
export interface UpdateListingResponseDto {
  /** The listing's UUID. Echoed back so clients can correlate the response. */
  readonly listingId: string;

  /** The seller's user ID. Unchanged by this operation. */
  readonly sellerId: string;

  /** Short game code (e.g. "BDO"). Unchanged by this operation. */
  readonly gameCode: string;

  /** Product category. Unchanged by this operation. */
  readonly productType: ProductType;

  /** Current title — reflects the update if title was provided. */
  readonly title: string;

  /** Current price in smallest currency unit — reflects the update if price was provided. */
  readonly price: number;

  /** ISO 4217 currency code. Unchanged by this operation. */
  readonly currency: string;

  /** Current stock quantity — reflects the update if quantity was provided. */
  readonly quantity: number;

  /**
   * Current status. Should always be DRAFT or ACTIVE after a successful update
   * (only editable statuses are accepted). Included so clients need not assume.
   */
  readonly status: ListingStatus;

  /** ISO 8601 creation timestamp. Unchanged by this operation. */
  readonly createdAt: string;

  /** ISO 8601 timestamp of the most recent mutation (this update). */
  readonly updatedAt: string;
}

/**
 * Map a Listing aggregate to an UpdateListingResponseDto.
 *
 * Only accesses public aggregate getters — never bypasses encapsulation.
 *
 * @example
 * listing.updatePrice(newPrice, correlationId);
 * await repo.save(listing);
 * return Result.ok(toUpdateListingResponseDto(listing));
 */
export function toUpdateListingResponseDto(listing: Listing): UpdateListingResponseDto {
  return {
    listingId:   listing.id.value,
    sellerId:    listing.sellerId,
    gameCode:    listing.gameCode,
    productType: listing.productType,
    title:       listing.title,
    price:       listing.price,
    currency:    listing.currency,
    quantity:    listing.quantity,
    status:      listing.status,
    createdAt:   listing.createdAt.toISOString(),
    updatedAt:   listing.updatedAt.toISOString(),
  };
}
