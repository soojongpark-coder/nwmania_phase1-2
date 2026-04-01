import { DomainException } from '../../../../shared/domain/exceptions/DomainException';
import { AccountStatus }  from '../enums/AccountStatus.enum';

/**
 * AccountListing domain exceptions.
 *
 * One exception class per business invariant — no generic catch-all.
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when a status transition is attempted that the state machine
 * does not permit (e.g. verify() on an already REVOKED account listing).
 */
export class InvalidAccountStatusTransitionException extends DomainException {
  readonly code = 'INVALID_ACCOUNT_STATUS_TRANSITION';

  constructor(accountListingId: string, from: AccountStatus, to: AccountStatus) {
    super(
      `AccountListing "${accountListingId}" cannot transition from ${from} to ${to}.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when attribute updates are attempted on a non-editable account
 * listing (FLAGGED or REVOKED).
 */
export class AccountListingNotEditableException extends DomainException {
  readonly code = 'ACCOUNT_LISTING_NOT_EDITABLE';

  constructor(accountListingId: string, currentStatus: AccountStatus) {
    super(
      `AccountListing "${accountListingId}" cannot be edited in status ${currentStatus}. ` +
      `Only PENDING_VERIFICATION and VERIFIED account listings accept updates.`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Thrown when flag() or revoke() is called without providing a reason.
 */
export class AccountListingReasonRequiredException extends DomainException {
  readonly code = 'ACCOUNT_LISTING_REASON_REQUIRED';

  constructor(accountListingId: string, action: string) {
    super(
      `AccountListing "${accountListingId}" requires a reason for "${action}".`,
    );
  }
}
