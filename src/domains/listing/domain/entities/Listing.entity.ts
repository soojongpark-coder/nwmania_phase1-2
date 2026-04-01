import { AggregateRoot }          from '../../../../shared/domain/base/AggregateRoot';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import { ListingId }               from '../value-objects/ListingId.vo';
import { ListingStatus, TERMINAL_LISTING_STATUSES, EDITABLE_LISTING_STATUSES } from '../enums/ListingStatus.enum';
import { ProductType }             from '../enums/ProductType.enum';
import { ProductAttribute, ProductAttributeSnapshot } from '../value-objects/ProductAttribute.vo';
import { ProductAttributeCollection } from '../models/ProductAttributeCollection';
import {
  ListingCreated,
  ListingPublished,
  ListingSoldOut,
  ListingRestocked,
  ListingSuspended,
  ListingRestored,
  ListingClosed,
  ListingPriceUpdated,
  ListingTitleUpdated,
  ListingQuantityUpdated,
  ListingAttributesSet,
  ListingAttributeUpdated,
  ListingAttributeRemoved,
} from '../events/ListingEvents';
import {
  InvalidListingTransitionException,
  ListingPublishWithZeroQuantityException,
  ListingNotActiveForPurchaseException,
  InsufficientListingQuantityException,
  ListingNotEditableException,
  AttributeNotFoundException,
} from '../exceptions/ListingExceptions';

// ─── Constants ────────────────────────────────────────────────────────────────

const TITLE_MAX_LENGTH     = 200;
const GAME_CODE_MAX_LENGTH = 50;
const REASON_MAX_LENGTH    = 500;

// ─── Snapshot ─────────────────────────────────────────────────────────────────

/**
 * Plain, serialisable snapshot of a Listing aggregate.
 *
 * Designed to map directly to a single `listings` DB table row.
 * The application layer uses this to persist and reconstitute the aggregate.
 *
 * ─── Currency note ────────────────────────────────────────────────────────────
 *
 *   `price` is always stored as a positive integer in the smallest currency
 *   unit (e.g. ₩50,000 is stored as 50000 for KRW). `currency` is the
 *   ISO 4217 code. Both are required — a price without a currency is meaningless.
 */
export interface ListingSnapshot {
  readonly id:          string;
  readonly sellerId:    string;
  readonly gameCode:    string;
  readonly productType: ProductType;
  readonly title:       string;
  /** Positive integer, smallest currency unit. */
  readonly price:       number;
  /** ISO 4217 currency code (e.g. "KRW"). */
  readonly currency:    string;
  /** Non-negative integer. 0 when status is SOLD_OUT. */
  readonly quantity:    number;
  readonly status:      ListingStatus;
  /** Product attributes (game-specific properties). Empty array when absent. */
  readonly attributes?: readonly ProductAttributeSnapshot[];
  /** Optimistic concurrency version. */
  readonly version:     number;
  readonly createdAt:   Date;
  readonly updatedAt:   Date;
}

// ─── Creation props ───────────────────────────────────────────────────────────

/**
 * Input required to create a brand-new Listing via Listing.create().
 * All fields are validated before the aggregate is constructed.
 */
export interface CreateListingProps {
  sellerId:      string;
  gameCode:      string;
  productType:   ProductType;
  title:         string;
  price:         number;
  currency:      string;
  quantity:      number;
  /** Optional product attributes (game-specific properties). */
  attributes?:   ProductAttribute[];
  correlationId: string;
}

// ─── Transition table ─────────────────────────────────────────────────────────

/**
 * Declarative transition table for Listing status.
 *
 * Maps each ListingStatus to the set of statuses it may legally transition INTO.
 * The aggregate's `assertCanTransition()` method consults this table.
 * Adding a new edge is a one-line change here — no conditionals to hunt down.
 *
 * Read as: "from status X, the listing may move to any status in Set Y".
 */
const ALLOWED_TRANSITIONS: ReadonlyMap<ListingStatus, ReadonlySet<ListingStatus>> =
  new Map([
    [
      ListingStatus.DRAFT,
      new Set([
        ListingStatus.ACTIVE,   // publish()
        ListingStatus.CLOSED,   // close() — seller discards draft
      ]),
    ],
    [
      ListingStatus.ACTIVE,
      new Set([
        ListingStatus.SOLD_OUT,  // decreaseQuantity() reaches 0
        ListingStatus.SUSPENDED, // suspend() — risk or admin action
        ListingStatus.CLOSED,    // close() — seller removes listing
      ]),
    ],
    [
      ListingStatus.SOLD_OUT,
      new Set([
        ListingStatus.ACTIVE,  // restock() — seller adds inventory
        ListingStatus.CLOSED,  // close() — seller removes listing
      ]),
    ],
    [
      ListingStatus.SUSPENDED,
      new Set([
        ListingStatus.ACTIVE,  // restore() — admin clears the flag
        ListingStatus.CLOSED,  // close() — admin closes while suspended
      ]),
    ],
    // CLOSED is terminal — no outgoing transitions.
    [ListingStatus.CLOSED, new Set()],
  ]);

// ─── Aggregate Root ───────────────────────────────────────────────────────────

/**
 * Listing — the aggregate root of the Listing bounded context.
 *
 * Owns the lifecycle of a single product offering posted by a seller.
 *
 * ─── Key invariants ───────────────────────────────────────────────────────────
 *
 *   1. Status transitions are only permitted via the named methods below.
 *      Setting `_status` directly is not allowed outside this class.
 *   2. Every transition guards against illegal moves via `assertCanTransition()`.
 *   3. Every successful transition raises a domain event.
 *   4. `quantity` is always non-negative. It reaches 0 precisely when status
 *      transitions to SOLD_OUT.
 *   5. `price` is always a positive integer (smallest currency unit).
 *   6. The Listing has NO knowledge of Trade, Wallet, or Payment internals.
 *      It only manages product availability state.
 *
 * ─── Responsibility boundary ──────────────────────────────────────────────────
 *
 *   IN scope:
 *     - Product availability (DRAFT, ACTIVE, SOLD_OUT, SUSPENDED, CLOSED)
 *     - Quantity tracking (decreaseQuantity, restock)
 *     - Price and title management
 *
 *   OUT of scope (handled by other bounded contexts):
 *     - Payment processing          → Payment domain
 *     - Funds reservation           → Wallet domain
 *     - Trade lifecycle             → Trade domain
 *     - Matching buyer to listing   → application layer
 *
 * ─── Construction ─────────────────────────────────────────────────────────────
 *
 *   New listing:        Listing.create(props)       — starts in DRAFT
 *   From persistence:   Listing.reconstitute(snap)  — replays stored state
 *
 *   Never call `new Listing(...)` directly — the static factories enforce
 *   validation and event raising.
 *
 * @example
 * // Create and publish a listing:
 * const listing = Listing.create({
 *   sellerId:      'usr_seller',
 *   gameCode:      'BNS',
 *   productType:   ProductType.GAME_ITEM,
 *   title:         'Moonwater Soul Shield x10',
 *   price:         50_000,
 *   currency:      'KRW',
 *   quantity:      5,
 *   correlationId: ctx.correlationId,
 * });
 *
 * listing.publish(ctx.correlationId);
 *
 * await listingRepo.save(listing);
 * const events = listing.pullDomainEvents();
 * await eventBus.publishAll(events);
 */
export class Listing extends AggregateRoot<ListingId> {
  private _sellerId:    string;
  private _gameCode:    string;
  private _productType: ProductType;
  private _title:       string;
  private _price:       number;
  private _currency:    string;
  private _quantity:    number;
  private _status:      ListingStatus;
  private _attributes:  ProductAttributeCollection;
  private _createdAt:   Date;
  private _updatedAt:   Date;

  // ─── Private constructor ───────────────────────────────────────────────────

  private constructor(snapshot: ListingSnapshot) {
    super(ListingId.from(snapshot.id), snapshot.version);
    this._sellerId    = snapshot.sellerId;
    this._gameCode    = snapshot.gameCode;
    this._productType = snapshot.productType;
    this._title       = snapshot.title;
    this._price       = snapshot.price;
    this._currency    = snapshot.currency;
    this._quantity    = snapshot.quantity;
    this._status      = snapshot.status;
    this._attributes  = snapshot.attributes?.length
      ? ProductAttributeCollection.fromSnapshots(snapshot.attributes as ProductAttributeSnapshot[])
      : ProductAttributeCollection.empty();
    this._createdAt   = new Date(snapshot.createdAt.getTime());
    this._updatedAt   = new Date(snapshot.updatedAt.getTime());
  }

  // ─── Static factories ──────────────────────────────────────────────────────

  /**
   * Create a brand-new Listing in DRAFT status.
   * Raises a ListingCreated domain event.
   *
   * @throws DomainInvariantException if any field fails validation.
   */
  static create(props: CreateListingProps): Listing {
    Listing._validateCreateProps(props);

    const now = new Date();
    const id  = ListingId.generate();

    const attrCollection = props.attributes?.length
      ? ProductAttributeCollection.from(props.attributes)
      : ProductAttributeCollection.empty();

    const listing = new Listing({
      id:          id.value,
      sellerId:    props.sellerId,
      gameCode:    props.gameCode.trim(),
      productType: props.productType,
      title:       props.title.trim(),
      price:       props.price,
      currency:    props.currency.trim().toUpperCase(),
      quantity:    props.quantity,
      status:      ListingStatus.DRAFT,
      attributes:  attrCollection.toSnapshots(),
      version:     0,
      createdAt:   now,
      updatedAt:   now,
    });

    listing.addDomainEvent(
      new ListingCreated({
        listingId:    id.value,
        sellerId:     props.sellerId,
        gameCode:     props.gameCode.trim(),
        productType:  props.productType,
        title:        props.title.trim(),
        price:        props.price,
        currency:     props.currency.trim().toUpperCase(),
        quantity:     props.quantity,
        createdAt:    now,
        correlationId: props.correlationId,
      }),
    );

    return listing;
  }

  /**
   * Reconstitute a Listing from a persistence snapshot (DB row).
   * Does NOT raise domain events — we are replaying existing state.
   */
  static reconstitute(snapshot: ListingSnapshot): Listing {
    return new Listing(snapshot);
  }

  // ─── Accessors (read-only) ─────────────────────────────────────────────────

  get sellerId():    string        { return this._sellerId; }
  get gameCode():    string        { return this._gameCode; }
  get productType(): ProductType   { return this._productType; }
  get title():       string        { return this._title; }
  get price():       number        { return this._price; }
  get currency():    string        { return this._currency; }
  get quantity():    number        { return this._quantity; }
  get status():      ListingStatus { return this._status; }
  get attributes():  ProductAttributeCollection { return this._attributes; }
  get createdAt():   Date          { return new Date(this._createdAt.getTime()); }
  get updatedAt():   Date          { return new Date(this._updatedAt.getTime()); }
  get isTerminal():  boolean       { return TERMINAL_LISTING_STATUSES.has(this._status); }

  // ─── State transitions ─────────────────────────────────────────────────────
  //
  // Pattern for every transition:
  //   1. assertCanTransition(target) — throws on illegal move
  //   2. Optional guard (e.g. quantity > 0 for publish)
  //   3. Mutate private state
  //   4. addDomainEvent(...)

  /**
   * DRAFT → ACTIVE
   *
   * Makes the listing visible and purchasable to buyers.
   *
   * @throws ListingPublishWithZeroQuantityException if quantity is 0.
   * @throws InvalidListingTransitionException if not currently DRAFT.
   */
  publish(correlationId: string): void {
    this.assertCanTransition(ListingStatus.ACTIVE);

    if (this._quantity === 0) {
      throw new ListingPublishWithZeroQuantityException(this._id.value);
    }

    this._status    = ListingStatus.ACTIVE;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingPublished({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        gameCode:     this._gameCode,
        productType:  this._productType,
        title:        this._title,
        price:        this._price,
        currency:     this._currency,
        quantity:     this._quantity,
        publishedAt:  this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * ACTIVE → SOLD_OUT (internal, triggered by decreaseQuantity)
   * Called automatically when quantity reaches 0 — not a public API.
   */
  private _markSoldOut(correlationId: string): void {
    this._status    = ListingStatus.SOLD_OUT;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingSoldOut({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        soldOutAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * ACTIVE — decrease available quantity by `amount`.
   *
   * Called by the application layer when a purchase is confirmed. The Listing
   * does not know about Trade or Payment — it only tracks inventory.
   *
   * Automatically transitions to SOLD_OUT if quantity reaches zero.
   *
   * @param amount       Positive integer. Must not exceed current quantity.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotActiveForPurchaseException if status is not ACTIVE.
   * @throws InsufficientListingQuantityException if amount > current quantity.
   * @throws DomainInvariantException if amount is not a positive integer.
   */
  decreaseQuantity(amount: number, correlationId: string): void {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new DomainInvariantException(
        'Listing',
        `decreaseQuantity: amount must be a positive integer, got ${amount}`,
      );
    }

    if (this._status !== ListingStatus.ACTIVE) {
      throw new ListingNotActiveForPurchaseException(this._id.value, this._status);
    }

    if (amount > this._quantity) {
      throw new InsufficientListingQuantityException(this._id.value, amount, this._quantity);
    }

    this._quantity -= amount;
    this._updatedAt = new Date();

    if (this._quantity === 0) {
      this._markSoldOut(correlationId);
    }
  }

  /**
   * SOLD_OUT | ACTIVE — increase available quantity by `amount`.
   *
   * If the listing is SOLD_OUT, automatically transitions back to ACTIVE.
   * Restocking an already-ACTIVE listing simply increases the count.
   *
   * @param amount       Positive integer to add to current quantity.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws DomainInvariantException if amount is not a positive integer.
   * @throws InvalidListingTransitionException if called on DRAFT, SUSPENDED, or CLOSED.
   */
  restock(amount: number, correlationId: string): void {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw new DomainInvariantException(
        'Listing',
        `restock: amount must be a positive integer, got ${amount}`,
      );
    }

    if (
      this._status !== ListingStatus.SOLD_OUT &&
      this._status !== ListingStatus.ACTIVE
    ) {
      throw new InvalidListingTransitionException(
        this._id.value,
        this._status,
        ListingStatus.ACTIVE,
      );
    }

    const wasSOLDOut = this._status === ListingStatus.SOLD_OUT;

    this._quantity += amount;
    this._updatedAt = new Date();

    if (wasSOLDOut) {
      this._status = ListingStatus.ACTIVE;
    }

    this.addDomainEvent(
      new ListingRestocked({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        newQuantity:  this._quantity,
        restockedAt:  this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * ACTIVE → SUSPENDED
   *
   * Blocks the listing from further purchases. Used by risk review or admin
   * action. The seller is notified via the ListingSuspended event.
   *
   * @param reason       Human-readable reason (displayed to seller, logged for audit).
   * @param correlationId Request correlation ID.
   *
   * @throws InvalidListingTransitionException if not currently ACTIVE.
   */
  suspend(reason: string, correlationId: string): void {
    this.assertCanTransition(ListingStatus.SUSPENDED);
    this._assertNonEmptyString(reason, 'reason', REASON_MAX_LENGTH);

    this._status    = ListingStatus.SUSPENDED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingSuspended({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        reason,
        suspendedAt:  this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * SUSPENDED → ACTIVE
   *
   * Admin restores a previously suspended listing. The listing resumes
   * normal availability with its original quantity and price.
   *
   * @param correlationId Request correlation ID.
   *
   * @throws InvalidListingTransitionException if not currently SUSPENDED.
   */
  restore(correlationId: string): void {
    this.assertCanTransition(ListingStatus.ACTIVE);

    this._status    = ListingStatus.ACTIVE;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingRestored({
        listingId:   this._id.value,
        sellerId:    this._sellerId,
        restoredAt:  this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Any non-terminal status → CLOSED
   *
   * Permanently removes the listing from the marketplace.
   * Called by the seller (voluntary removal) or by an admin (enforcement).
   *
   * TERMINAL — no further transitions are permitted after this.
   *
   * @param reason       Why the listing is being closed (required for audit).
   * @param correlationId Request correlation ID.
   *
   * @throws InvalidListingTransitionException if already CLOSED.
   */
  close(reason: string, correlationId: string): void {
    this.assertCanTransition(ListingStatus.CLOSED);
    this._assertNonEmptyString(reason, 'reason', REASON_MAX_LENGTH);

    const closedFromStatus = this._status;
    this._status    = ListingStatus.CLOSED;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingClosed({
        listingId:        this._id.value,
        sellerId:         this._sellerId,
        closedFromStatus,
        reason,
        closedAt:         this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Update the listing price.
   *
   * Allowed only in DRAFT or ACTIVE. A SOLD_OUT or SUSPENDED listing must
   * be restored before its price can be changed.
   *
   * @param newPrice     Positive integer, smallest currency unit.
   * @param correlationId Request correlation ID.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   * @throws DomainInvariantException if newPrice is not a positive integer.
   */
  updatePrice(newPrice: number, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    if (!Number.isInteger(newPrice) || newPrice <= 0) {
      throw new DomainInvariantException(
        'Listing',
        `price must be a positive integer (smallest currency unit), got ${newPrice}`,
      );
    }

    const oldPrice  = this._price;
    this._price     = newPrice;
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingPriceUpdated({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        oldPrice,
        newPrice,
        currency:     this._currency,
        updatedAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Update the listing title.
   *
   * Allowed only in DRAFT or ACTIVE. Title edits on SOLD_OUT, SUSPENDED, or
   * CLOSED listings are rejected — the seller must restore/restock first.
   *
   * @param newTitle      Non-empty string, max 200 characters.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   * @throws DomainInvariantException    if newTitle is empty or too long.
   */
  updateTitle(newTitle: string, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    this._assertNonEmptyString(newTitle, 'title', TITLE_MAX_LENGTH);

    const oldTitle  = this._title;
    this._title     = newTitle.trim();
    this._updatedAt = new Date();

    this.addDomainEvent(
      new ListingTitleUpdated({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        oldTitle,
        newTitle:     this._title,
        updatedAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Set the listing quantity to an absolute value.
   *
   * This is a seller-initiated inventory correction — it replaces the current
   * quantity with `newQuantity` entirely. It is distinct from:
   *   - `restock(amount)`         — incremental add (seller adds stock)
   *   - `decreaseQuantity(amount)` — purchase-driven decrement
   *
   * Allowed only in DRAFT or ACTIVE. SOLD_OUT, SUSPENDED, and CLOSED listings
   * cannot have their quantity set directly — restore/restock first.
   *
   * @param newQuantity   Positive integer (> 0). Use `close()` to deactivate
   *                      a listing entirely rather than setting quantity to 0.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   * @throws DomainInvariantException    if newQuantity is not a positive integer.
   */
  updateQuantity(newQuantity: number, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    if (!Number.isInteger(newQuantity) || newQuantity <= 0) {
      throw new DomainInvariantException(
        'Listing',
        `quantity must be a positive integer, got ${newQuantity}`,
      );
    }

    const oldQuantity  = this._quantity;
    this._quantity     = newQuantity;
    this._updatedAt    = new Date();

    this.addDomainEvent(
      new ListingQuantityUpdated({
        listingId:    this._id.value,
        sellerId:     this._sellerId,
        oldQuantity,
        newQuantity,
        updatedAt:    this._updatedAt,
        correlationId,
      }),
    );
  }

  // ─── Attribute mutations ────────────────────────────────────────────────────

  /**
   * Replace the entire attribute collection.
   *
   * Allowed only in DRAFT or ACTIVE.
   *
   * @param collection    The new attribute collection.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   */
  setAttributes(collection: ProductAttributeCollection, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    this._attributes = collection;
    this._updatedAt  = new Date();

    this.addDomainEvent(
      new ListingAttributesSet({
        listingId:     this._id.value,
        sellerId:      this._sellerId,
        attributes:    collection.toSnapshots(),
        updatedAt:     this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Add or replace a single attribute.
   *
   * Allowed only in DRAFT or ACTIVE.
   *
   * @param attribute     The attribute to set.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   */
  setAttribute(attribute: ProductAttribute, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    const oldAttr    = this._attributes.get(attribute.key);
    this._attributes = this._attributes.set(attribute);
    this._updatedAt  = new Date();

    this.addDomainEvent(
      new ListingAttributeUpdated({
        listingId:     this._id.value,
        sellerId:      this._sellerId,
        key:           attribute.key,
        oldValue:      oldAttr ? oldAttr.toSnapshot() : null,
        newValue:      attribute.toSnapshot(),
        updatedAt:     this._updatedAt,
        correlationId,
      }),
    );
  }

  /**
   * Remove a single attribute by key.
   *
   * Allowed only in DRAFT or ACTIVE.
   *
   * @param key           The attribute key to remove.
   * @param correlationId Request correlation ID for event tracing.
   *
   * @throws ListingNotEditableException if status is not DRAFT or ACTIVE.
   * @throws AttributeNotFoundException if the key does not exist.
   */
  removeAttribute(key: string, correlationId: string): void {
    if (!EDITABLE_LISTING_STATUSES.has(this._status)) {
      throw new ListingNotEditableException(this._id.value, this._status);
    }

    const existing = this._attributes.get(key);
    if (!existing) {
      throw new AttributeNotFoundException(key, this._id.value);
    }

    this._attributes = this._attributes.remove(key);
    this._updatedAt  = new Date();

    this.addDomainEvent(
      new ListingAttributeRemoved({
        listingId:     this._id.value,
        sellerId:      this._sellerId,
        key,
        removedValue:  existing.toSnapshot(),
        updatedAt:     this._updatedAt,
        correlationId,
      }),
    );
  }

  // ─── Persistence ──────────────────────────────────────────────────────────

  /**
   * Produce a plain, serialisable snapshot of the aggregate's current state.
   *
   * Called exclusively by repository implementations. Domain logic must never
   * use this — work with the typed entity instead.
   */
  toSnapshot(): ListingSnapshot {
    return {
      id:          this._id.value,
      sellerId:    this._sellerId,
      gameCode:    this._gameCode,
      productType: this._productType,
      title:       this._title,
      price:       this._price,
      currency:    this._currency,
      quantity:    this._quantity,
      status:      this._status,
      attributes:  this._attributes.toSnapshots(),
      version:     this._version,
      createdAt:   new Date(this._createdAt.getTime()),
      updatedAt:   new Date(this._updatedAt.getTime()),
    };
  }

  // ─── Private guards ────────────────────────────────────────────────────────

  /**
   * Verify the transition to `target` is permitted from the current status.
   * Throws InvalidListingTransitionException if not.
   */
  private assertCanTransition(target: ListingStatus): void {
    const allowed = ALLOWED_TRANSITIONS.get(this._status);
    if (!allowed || !allowed.has(target)) {
      throw new InvalidListingTransitionException(this._id.value, this._status, target);
    }
  }

  /** Validate a required string field: non-empty, within max length. */
  private _assertNonEmptyString(value: string, fieldName: string, maxLength: number): void {
    if (!value || value.trim().length === 0) {
      throw new DomainInvariantException('Listing', `${fieldName} must not be empty`);
    }
    if (value.length > maxLength) {
      throw new DomainInvariantException(
        'Listing',
        `${fieldName} must not exceed ${maxLength} characters`,
      );
    }
  }

  /**
   * Validate all CreateListingProps before construction.
   * Throws DomainInvariantException on the first failing rule.
   */
  private static _validateCreateProps(props: CreateListingProps): void {
    if (!props.sellerId || props.sellerId.trim().length === 0) {
      throw new DomainInvariantException('Listing', 'sellerId must not be empty');
    }

    if (!props.gameCode || props.gameCode.trim().length === 0) {
      throw new DomainInvariantException('Listing', 'gameCode must not be empty');
    }
    if (props.gameCode.trim().length > GAME_CODE_MAX_LENGTH) {
      throw new DomainInvariantException(
        'Listing',
        `gameCode must not exceed ${GAME_CODE_MAX_LENGTH} characters`,
      );
    }

    if (!props.title || props.title.trim().length === 0) {
      throw new DomainInvariantException('Listing', 'title must not be empty');
    }
    if (props.title.trim().length > TITLE_MAX_LENGTH) {
      throw new DomainInvariantException(
        'Listing',
        `title must not exceed ${TITLE_MAX_LENGTH} characters`,
      );
    }

    if (!props.currency || props.currency.trim().length === 0) {
      throw new DomainInvariantException('Listing', 'currency must not be empty');
    }

    if (!Number.isInteger(props.price) || props.price <= 0) {
      throw new DomainInvariantException(
        'Listing',
        `price must be a positive integer (smallest currency unit), got ${props.price}`,
      );
    }

    if (!Number.isInteger(props.quantity) || props.quantity < 0) {
      throw new DomainInvariantException(
        'Listing',
        `quantity must be a non-negative integer, got ${props.quantity}`,
      );
    }
  }
}
