import { ListingStatus } from '../../domain/enums/ListingStatus.enum';
import { Listing }       from '../../domain/entities/Listing.entity';

/**
 * Response DTO returned by the CloseListingUseCase on success.
 *
 * Intentionally minimal — a close operation is a terminal action. The client
 * needs confirmation that the listing is closed and when it happened; the full
 * listing state is available via the GetListing read path if required.
 *
 * ─── What is intentionally omitted ───────────────────────────────────────────
 *
 *   - `reason`     — audit data; not surfaced back to the caller.
 *   - Full listing fields (title, price, quantity, …) — use GetListing for reads.
 *   - `version`    — optimistic concurrency detail; not a client concern.
 *   - Domain events — dispatched internally; never surfaced in the response.
 */
export interface CloseListingResponseDto {
  /** The listing's UUID. Echoed back so clients can correlate the response. */
  readonly listingId: string;

  /**
   * Final status. Always `CLOSED` on success — included explicitly so
   * clients need not assume it after a successful 200 response.
   */
  readonly status: ListingStatus;

  /**
   * ISO 8601 timestamp at which the listing was closed.
   * Derived from the aggregate's `updatedAt` field, which the domain sets to
   * `new Date()` inside `close()`.
   */
  readonly closedAt: string;
}

/**
 * Map a Listing aggregate (post-close) to a CloseListingResponseDto.
 *
 * @example
 * listing.close(reason, correlationId);
 * await repo.save(listing);
 * return Result.ok(toCloseListingResponseDto(listing));
 */
export function toCloseListingResponseDto(listing: Listing): CloseListingResponseDto {
  return {
    listingId: listing.id.value,
    status:    listing.status,
    closedAt:  listing.updatedAt.toISOString(),
  };
}
