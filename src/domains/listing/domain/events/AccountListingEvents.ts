import { BaseDomainEvent }          from '../../../../shared/domain/base/DomainEvent';
import { AccountStatus }            from '../enums/AccountStatus.enum';
import { ProductAttributeSnapshot } from '../value-objects/ProductAttribute.vo';

/**
 * AccountListing domain events.
 *
 * Naming convention: `listing.account_listing.<past-tense-verb>`
 *
 * Events are collected on the AccountListing aggregate and dispatched
 * by the application layer after a successful repository.save().
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a new AccountListing is created (status = PENDING_VERIFICATION).
 */
export class AccountListingCreated extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.created';

  readonly listingId:  string;
  readonly sellerId:   string;
  readonly gameCode:   string;
  readonly attributes: readonly ProductAttributeSnapshot[];
  readonly createdAt:  Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    gameCode:         string;
    attributes:       readonly ProductAttributeSnapshot[];
    createdAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId  = payload.listingId;
    this.sellerId   = payload.sellerId;
    this.gameCode   = payload.gameCode;
    this.attributes = payload.attributes;
    this.createdAt  = payload.createdAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when an AccountListing is verified (PENDING_VERIFICATION → VERIFIED
 * or FLAGGED → VERIFIED).
 */
export class AccountListingVerified extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.verified';

  readonly listingId:   string;
  readonly sellerId:    string;
  readonly fromStatus:  AccountStatus;
  readonly updatedAt:   Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    fromStatus:       AccountStatus;
    updatedAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId  = payload.listingId;
    this.sellerId   = payload.sellerId;
    this.fromStatus = payload.fromStatus;
    this.updatedAt  = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when an AccountListing is flagged for review.
 */
export class AccountListingFlagged extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.flagged';

  readonly listingId:   string;
  readonly sellerId:    string;
  readonly fromStatus:  AccountStatus;
  readonly reason:      string;
  readonly updatedAt:   Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    fromStatus:       AccountStatus;
    reason:           string;
    updatedAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId  = payload.listingId;
    this.sellerId   = payload.sellerId;
    this.fromStatus = payload.fromStatus;
    this.reason     = payload.reason;
    this.updatedAt  = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a flag is cleared and the account listing returns to VERIFIED.
 */
export class AccountListingFlagCleared extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.flag_cleared';

  readonly listingId:  string;
  readonly sellerId:   string;
  readonly updatedAt:  Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    updatedAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId = payload.listingId;
    this.sellerId  = payload.sellerId;
    this.updatedAt = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when an AccountListing is permanently revoked (terminal).
 */
export class AccountListingRevoked extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.revoked';

  readonly listingId:   string;
  readonly sellerId:    string;
  readonly fromStatus:  AccountStatus;
  readonly reason:      string;
  readonly updatedAt:   Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    fromStatus:       AccountStatus;
    reason:           string;
    updatedAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId  = payload.listingId;
    this.sellerId   = payload.sellerId;
    this.fromStatus = payload.fromStatus;
    this.reason     = payload.reason;
    this.updatedAt  = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the account listing's attributes are updated.
 */
export class AccountListingAttributesUpdated extends BaseDomainEvent {
  readonly eventType = 'listing.account_listing.attributes_updated';

  readonly listingId:  string;
  readonly sellerId:   string;
  readonly attributes: readonly ProductAttributeSnapshot[];
  readonly updatedAt:  Date;

  constructor(payload: {
    accountListingId: string;
    listingId:        string;
    sellerId:         string;
    attributes:       readonly ProductAttributeSnapshot[];
    updatedAt:        Date;
    correlationId:    string;
  }) {
    super(payload.accountListingId, payload.correlationId);
    this.listingId  = payload.listingId;
    this.sellerId   = payload.sellerId;
    this.attributes = payload.attributes;
    this.updatedAt  = payload.updatedAt;
  }
}
