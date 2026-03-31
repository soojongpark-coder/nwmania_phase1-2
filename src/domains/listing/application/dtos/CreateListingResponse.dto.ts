import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { ProductType }   from '../../domain/enums/ProductType.enum';
import { Listing }       from '../../domain/entities/Listing.entity';

/**
 * Response DTO returned by the CreateListingUseCase on success.
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - Contains only scalar, serialisable values — no domain entities or value
 *     objects cross this boundary. The controller receives this and wraps it
 *     in an ApiResponse envelope before sending to the client.
 *
 *   - `status` is always `ACTIVE` for a freshly created listing because the
 *     use case immediately publishes the listing after creation. It is included
 *     explicitly so clients do not need to assume it.
 *
 *   - `createdAt` is an ISO 8601 string, not a Date object, so JSON
 *     serialisation is unambiguous regardless of the HTTP framework used.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `version` — optimistic concurrency detail; not a client concern.
 *   - Domain events — dispatched internally; never surfaced in the response.
 *   - `updatedAt` — same as `createdAt` at creation time; clients can compute
 *     it if needed. Included in read (GetListing) responses instead.
 */
export interface CreateListingResponseDto {
  /** The newly assigned listing ID (UUID v4). */
  readonly listingId: string;

  /** The seller's user ID. */
  readonly sellerId: string;

  /** Short game code (e.g. "BDO"). */
  readonly gameCode: string;

  /** Category of the listed product. */
  readonly productType: ProductType;

  /** Display title shown to buyers. */
  readonly title: string;

  /**
   * Asking price in the smallest currency unit (e.g. ₩50,000 → 50000 for KRW).
   * Always a positive integer.
   */
  readonly price: number;

  /** ISO 4217 currency code (e.g. "KRW"). */
  readonly currency: string;

  /**
   * Number of units currently available.
   * Always > 0 at creation — a listing is published with at least 1 unit.
   */
  readonly quantity: number;

  /**
   * Current listing status. Always `ACTIVE` at creation.
   * Included explicitly so clients need not assume it.
   */
  readonly status: ListingStatus;

  /** ISO 8601 timestamp of listing creation. */
  readonly createdAt: string;
}

/**
 * Map a Listing aggregate to a CreateListingResponseDto.
 *
 * Lives alongside the DTO so the use case does not embed mapping logic.
 * Only public aggregate getters are used here — this mapper must never
 * bypass encapsulation via internal fields.
 *
 * @example
 * const dto = toCreateListingResponseDto(listing);
 * return Result.ok(dto);
 */
export function toCreateListingResponseDto(listing: Listing): CreateListingResponseDto {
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
  };
}
