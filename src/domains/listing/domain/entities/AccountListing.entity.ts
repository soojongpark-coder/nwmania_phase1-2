import { AggregateRoot }              from '../../../../shared/domain/base/AggregateRoot';
import { DomainInvariantException }  from '../../../../shared/domain/exceptions/DomainException';
import { AccountListingId }          from '../value-objects/AccountListingId.vo';
import { ProductAttribute, ProductAttributeSnapshot } from '../value-objects/ProductAttribute.vo';
import { ProductAttributeCollection } from '../models/ProductAttributeCollection';
import {
  AccountStatus,
  EDITABLE_ACCOUNT_STATUSES,
  TERMINAL_ACCOUNT_STATUSES,
  ALLOWED_ACCOUNT_TRANSITIONS,
}                                    from '../enums/AccountStatus.enum';
import {
  AccountListingCreated,
  AccountListingVerified,
  AccountListingFlagged,
  AccountListingFlagCleared,
  AccountListingRevoked,
  AccountListingAttributesUpdated,
}                                    from '../events/AccountListingEvents';
import {
  InvalidAccountStatusTransitionException,
  AccountListingNotEditableException,
  AccountListingReasonRequiredException,
}                                    from '../exceptions/AccountListingExceptions';

// ─── Constants ────────────────────────────────────────────────────────────────

const REASON_MAX_LENGTH = 500;

// ─── Snapshot ─────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable snapshot of an AccountListing aggregate.
 *
 * The `listingId` field references the base Listing aggregate by ID
 * (composition, not inheritance). The base Listing owns product
 * availability (DRAFT → ACTIVE → CLOSED); this aggregate owns the
 * account verification lifecycle.
 */
export interface AccountListingSnapshot {
  readonly id:            string;
  /** Reference to the base Listing aggregate (UUID). */
  readonly listingId:     string;
  readonly sellerId:      string;
  readonly gameCode:      string;
  readonly accountStatus: AccountStatus;
  readonly attributes:    readonly ProductAttributeSnapshot[];
  readonly flagReason:    string | null;
  readonly revokeReason:  string | null;
  readonly version:       number;
  readonly createdAt:     Date;
  readonly updatedAt:     Date;
}

// ─── Creation props ───────────────────────────────────────────────────────────

export interface CreateAccountListingProps {
  /** The base Listing aggregate ID that this AccountListing extends. */
  listingId:     string;
  sellerId:      string;
  gameCode:      string;
  /** Account-specific attributes (level, server, class, etc.). */
  attributes?:   ProductAttribute[];
  correlationId: string;
}

// ─── Aggregate Root ───────────────────────────────────────────────────────────

/**
 * AccountListing — aggregate root for the account verification lifecycle.
 *
 * Represents the account-specific aspects of a GAME_ACCOUNT listing. It is
 * a **separate aggregate** from Listing, linked by `listingId` (composition).
 *
 * ─── Responsibility boundary ──────────────────────────────────────────────────
 *
 *   IN scope:
 *     - Account verification status (PENDING → VERIFIED → FLAGGED → REVOKED)
 *     - Account-specific attributes (level, server, class, etc.)
 *     - Flag and revoke reasons
 *
 *   OUT of scope (owned by other aggregates / domains):
 *     - Product availability (Listing aggregate)
 *     - Trade lifecycle (Trade domain)
 *     - Payment processing (Payment domain)
 *     - Game-specific schema validation (application layer)
 *
 * ─── Relationship to Listing ──────────────────────────────────────────────────
 *
 *   AccountListing references Listing by ID. It does NOT inherit from or
 *   embed a Listing instance. The two aggregates have independent lifecycles:
 *
 *     Listing:        DRAFT → ACTIVE → SOLD_OUT / SUSPENDED → CLOSED
 *     AccountListing: PENDING_VERIFICATION → VERIFIED → FLAGGED → REVOKED
 *
 *   A GAME_ACCOUNT listing is only tradeable when BOTH the Listing is ACTIVE
 *   AND the AccountListing is VERIFIED. This cross-aggregate check happens
 *   at the application layer (use case), not inside either aggregate.
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New:              AccountListing.create(props)      — starts PENDING_VERIFICATION
 *   From persistence: AccountListing.reconstitute(snap) — replays stored state
 */
export class AccountListing extends AggregateRoot<AccountListingId> {
  private _listingId:     string;
  private _sellerId:      string;
  private _gameCode:      string;
  private _accountStatus: AccountStatus;
  private _attributes:    ProductAttributeCollection;
  private _flagReason:    string | null;
  private _revokeReason:  string | null;
  private _createdAt:     Date;
  private _updatedAt:     Date;

  // ─── Private constructor ───────────────────────────────────────────────────

  private constructor(snapshot: AccountListingSnapshot) {
    super(AccountListingId.from(snapshot.id), snapshot.version);
    this._listingId     = snapshot.listingId;
    this._sellerId      = snapshot.sellerId;
    this._gameCode      = snapshot.gameCode;
    this._accountStatus = snapshot.accountStatus;
    this._attributes    = snapshot.attributes?.length
      ? ProductAttributeCollection.fromSnapshots(snapshot.attributes as ProductAttributeSnapshot[])
      : ProductAttributeCollection.empty();
    this._flagReason    = snapshot.flagReason;
    this._revokeReason  = snapshot.revokeReason;
    this._createdAt     = new Date(snapshot.createdAt.getTime());
    this._updatedAt     = new Date(snapshot.updatedAt.getTime());
  }

  // ─── Static factories ──────────────────────────────────────────────────────

  /**
   * Create a new AccountListing in PENDING_VERIFICATION status.
   * Raises an AccountListingCreated domain event.
   */
  static create(props: CreateAccountListingProps): AccountListing {
    if (!props.listingId || props.listingId.trim().length === 0) {
      throw new DomainInvariantException('AccountListing', 'listingId must not be empty');
    }
    if (!props.sellerId || props.sellerId.trim().length === 0) {
      throw new DomainInvariantException('AccountListing', 'sellerId must not be empty');
    }
    if (!props.gameCode || props.gameCode.trim().length === 0) {
      throw new DomainInvariantException('AccountListing', 'gameCode must not be empty');
    }

    const now = new Date();
    const id  = AccountListingId.generate();

    const attrCollection = props.attributes?.length
      ? ProductAttributeCollection.from(props.attributes)
      : ProductAttributeCollection.empty();

    const accountListing = new AccountListing({
      id:            id.value,
      listingId:     props.listingId.trim(),
      sellerId:      props.sellerId.trim(),
      gameCode:      props.gameCode.trim(),
      accountStatus: AccountStatus.PENDING_VERIFICATION,
      attributes:    attrCollection.toSnapshots(),
      flagReason:    null,
      revokeReason:  null,
      version:       0,
      createdAt:     now,
      updatedAt:     now,
    });

    accountListing.addDomainEvent(
      new AccountListingCreated({
        accountListingId: id.value,
        listingId:        props.listingId.trim(),
        sellerId:         props.sellerId.trim(),
        gameCode:         props.gameCode.trim(),
        attributes:       attrCollection.toSnapshots(),
        createdAt:        now,
        correlationId:    props.correlationId,
      }),
    );

    return accountListing;
  }

  /**
   * Reconstitute from a persistence snapshot.
   * Does NOT raise domain events.
   */
  static reconstitute(snapshot: AccountListingSnapshot): AccountListing {
    return new AccountListing(snapshot);
  }

  // ─── Accessors (read-only) ─────────────────────────────────────────────────

  get listingId():     string                      { return this._listingId; }
  get sellerId():      string                      { return this._sellerId; }
  get gameCode():      string                      { return this._gameCode; }
  get accountStatus(): AccountStatus               { return this._accountStatus; }
  get attributes():    ProductAttributeCollection   { return this._attributes; }
  get flagReason():    string | null                { return this._flagReason; }
  get revokeReason():  string | null                { return this._revokeReason; }
  get createdAt():     Date                         { return new Date(this._createdAt.getTime()); }
  get updatedAt():     Date                         { return new Date(this._updatedAt.getTime()); }
  get isTerminal():    boolean                      { return TERMINAL_ACCOUNT_STATUSES.has(this._accountStatus); }
  get isVerified():    boolean                      { return this._accountStatus === AccountStatus.VERIFIED; }

  // ─── State transitions ─────────────────────────────────────────────────────

  /**
   * PENDING_VERIFICATION → VERIFIED, or FLAGGED → VERIFIED.
   *
   * Confirms the account details are valid and the listing is eligible
   * for trade.
   */
  verify(correlationId: string): void {
    this._assertCanTransition(AccountStatus.VERIFIED);

    const fromStatus    = this._accountStatus;
    this._accountStatus = AccountStatus.VERIFIED;
    this._flagReason    = null; // clear any prior flag reason
    this._updatedAt     = new Date();

    this.addDomainEvent(
      new AccountListingVerified({
        accountListingId: this._id.value,
        listingId:        this._listingId,
        sellerId:         this._sellerId,
        fromStatus,
        updatedAt:        this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * PENDING_VERIFICATION → FLAGGED, or VERIFIED → FLAGGED.
   *
   * Marks the account listing for review due to suspicious activity
   * or a detected discrepancy. Requires a reason.
   */
  flag(reason: string, correlationId: string): void {
    this._assertReasonProvided(reason, 'flag');
    this._assertCanTransition(AccountStatus.FLAGGED);

    const fromStatus    = this._accountStatus;
    this._accountStatus = AccountStatus.FLAGGED;
    this._flagReason    = reason.trim();
    this._updatedAt     = new Date();

    this.addDomainEvent(
      new AccountListingFlagged({
        accountListingId: this._id.value,
        listingId:        this._listingId,
        sellerId:         this._sellerId,
        fromStatus,
        reason:           this._flagReason,
        updatedAt:        this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * FLAGGED → VERIFIED.
   *
   * Clears a flag after review determines it was a false positive.
   */
  clearFlag(correlationId: string): void {
    this._assertCanTransition(AccountStatus.VERIFIED);

    this._accountStatus = AccountStatus.VERIFIED;
    this._flagReason    = null;
    this._updatedAt     = new Date();

    this.addDomainEvent(
      new AccountListingFlagCleared({
        accountListingId: this._id.value,
        listingId:        this._listingId,
        sellerId:         this._sellerId,
        updatedAt:        this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * VERIFIED → REVOKED, or FLAGGED → REVOKED.
   *
   * Permanently invalidates the account listing. Terminal status.
   * Requires a reason.
   */
  revoke(reason: string, correlationId: string): void {
    this._assertReasonProvided(reason, 'revoke');
    this._assertCanTransition(AccountStatus.REVOKED);

    const fromStatus    = this._accountStatus;
    this._accountStatus = AccountStatus.REVOKED;
    this._revokeReason  = reason.trim();
    this._updatedAt     = new Date();

    this.addDomainEvent(
      new AccountListingRevoked({
        accountListingId: this._id.value,
        listingId:        this._listingId,
        sellerId:         this._sellerId,
        fromStatus,
        reason:           this._revokeReason,
        updatedAt:        this._updatedAt,
        correlationId,
      }),
    );
  }

  // ─── Attribute mutations ───────────────────────────────────────────────────

  /**
   * Replace the entire attribute collection.
   *
   * Allowed only in PENDING_VERIFICATION or VERIFIED.
   */
  updateAttributes(collection: ProductAttributeCollection, correlationId: string): void {
    if (!EDITABLE_ACCOUNT_STATUSES.has(this._accountStatus)) {
      throw new AccountListingNotEditableException(this._id.value, this._accountStatus);
    }

    this._attributes = collection;
    this._updatedAt  = new Date();

    this.addDomainEvent(
      new AccountListingAttributesUpdated({
        accountListingId: this._id.value,
        listingId:        this._listingId,
        sellerId:         this._sellerId,
        attributes:       collection.toSnapshots(),
        updatedAt:        this._updatedAt,
        correlationId,
      }),
    );
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  toSnapshot(): AccountListingSnapshot {
    return {
      id:            this._id.value,
      listingId:     this._listingId,
      sellerId:      this._sellerId,
      gameCode:      this._gameCode,
      accountStatus: this._accountStatus,
      attributes:    this._attributes.toSnapshots(),
      flagReason:    this._flagReason,
      revokeReason:  this._revokeReason,
      version:       this._version,
      createdAt:     new Date(this._createdAt.getTime()),
      updatedAt:     new Date(this._updatedAt.getTime()),
    };
  }

  // ─── Private guards ────────────────────────────────────────────────────────

  private _assertCanTransition(target: AccountStatus): void {
    const allowed = ALLOWED_ACCOUNT_TRANSITIONS.get(this._accountStatus);
    if (!allowed || !allowed.has(target)) {
      throw new InvalidAccountStatusTransitionException(
        this._id.value,
        this._accountStatus,
        target,
      );
    }
  }

  private _assertReasonProvided(reason: string, action: string): void {
    if (!reason || reason.trim().length === 0) {
      throw new AccountListingReasonRequiredException(this._id.value, action);
    }
    if (reason.trim().length > REASON_MAX_LENGTH) {
      throw new DomainInvariantException(
        'AccountListing',
        `${action} reason must not exceed ${REASON_MAX_LENGTH} characters`,
      );
    }
  }
}
