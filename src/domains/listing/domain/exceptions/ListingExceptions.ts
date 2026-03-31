import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { ListingStatus }   from '../enums/ListingStatus.enum';

/**
 * Listing domain exceptions.
 *
 * All extend DomainException (httpStatus 422 by default) so the global error
 * handler maps them to appropriate HTTP responses without any controller logic.
 *
 * Rule: one exception class per business invariant — no generic "ListingError"
 * catch-all that forces callers to parse message strings.
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a status transition is attempted that the state machine does
 * not permit (e.g. publish() on a CLOSED listing).
 */
export class InvalidListingTransitionException extends DomainException {
  readonly code = 'INVALID_LISTING_TRANSITION';

  constructor(listingId: string, from: ListingStatus, to: ListingStatus) {
    super(
      `Listing "${listingId}" cannot transition from ${from} to ${to}.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when publish() is called on a listing whose quantity is zero.
 * A seller must add stock before a listing can go live.
 */
export class ListingPublishWithZeroQuantityException extends DomainException {
  readonly code = 'LISTING_PUBLISH_ZERO_QUANTITY';

  constructor(listingId: string) {
    super(
      `Listing "${listingId}" cannot be published with a quantity of zero. ` +
      `Add stock before publishing.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when decreaseQuantity() is called on a listing that is not ACTIVE.
 * Only active listings can have their quantity reduced (e.g. on purchase).
 */
export class ListingNotActiveForPurchaseException extends DomainException {
  readonly code = 'LISTING_NOT_ACTIVE';

  constructor(listingId: string, currentStatus: ListingStatus) {
    super(
      `Listing "${listingId}" is not available for purchase — ` +
      `current status is ${currentStatus}.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a requested quantity decrease exceeds the available stock.
 * Guards against overselling — the purchase flow must check this before
 * creating a Trade.
 */
export class InsufficientListingQuantityException extends DomainException {
  readonly code = 'INSUFFICIENT_LISTING_QUANTITY';

  constructor(listingId: string, requested: number, available: number) {
    super(
      `Listing "${listingId}" has insufficient quantity — ` +
      `requested ${requested}, available ${available}.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when price or title is edited on a listing whose status does not
 * permit edits (SOLD_OUT, SUSPENDED, CLOSED).
 */
export class ListingNotEditableException extends DomainException {
  readonly code = 'LISTING_NOT_EDITABLE';

  constructor(listingId: string, currentStatus: ListingStatus) {
    super(
      `Listing "${listingId}" cannot be edited in status ${currentStatus}. ` +
      `Only DRAFT and ACTIVE listings accept field updates.`,
    );
  }
}
