import { BaseDomainEvent }          from '../../../../shared/domain/base/DomainEvent';
import { ListingStatus }             from '../enums/ListingStatus.enum';
import { ProductType }               from '../enums/ProductType.enum';
import { ProductAttributeSnapshot }  from '../value-objects/ProductAttribute.vo';

/**
 * Listing domain events.
 *
 * Naming convention: `listing.listing.<past-tense-verb>`
 *
 * Rules:
 *   - Every field is readonly — events are immutable facts.
 *   - No aggregate instances in the payload — only scalar values and IDs.
 *   - Include enough data so a subscriber can act without querying the DB.
 *   - Every event carries `correlationId` from the originating request context.
 *
 * Events are collected on the Listing aggregate via `addDomainEvent()` and
 * dispatched by the application layer AFTER a successful repository.save().
 *
 * ─── Subscriber guidance ──────────────────────────────────────────────────────
 *
 *   listing.listing.created          → search indexing (Phase 3), seller dashboard
 *   listing.listing.published        → search indexing, notify watchers
 *   listing.listing.sold_out         → notify seller, remove from search results
 *   listing.listing.restocked        → re-index, notify watchers
 *   listing.listing.suspended        → notify seller, remove from search results
 *   listing.listing.restored         → re-index, notify seller
 *   listing.listing.closed           → remove from search index, archive
 *   listing.listing.price_updated    → re-index with new price
 *   listing.listing.title_updated    → re-index with new title
 *   listing.listing.quantity_updated → re-index with new quantity
 */

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a new Listing is created (status = DRAFT).
 *
 * Subscribers: seller dashboard, audit log.
 */
export class ListingCreated extends BaseDomainEvent {
  readonly eventType = 'listing.listing.created';

  readonly sellerId:    string;
  readonly gameCode:    string;
  readonly productType: ProductType;
  readonly title:       string;
  readonly price:       number;
  readonly currency:    string;
  readonly quantity:    number;
  readonly createdAt:   Date;

  constructor(payload: {
    listingId:   string;
    sellerId:    string;
    gameCode:    string;
    productType: ProductType;
    title:       string;
    price:       number;
    currency:    string;
    quantity:    number;
    createdAt:   Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId    = payload.sellerId;
    this.gameCode    = payload.gameCode;
    this.productType = payload.productType;
    this.title       = payload.title;
    this.price       = payload.price;
    this.currency    = payload.currency;
    this.quantity    = payload.quantity;
    this.createdAt   = payload.createdAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a Listing is published (DRAFT → ACTIVE).
 *
 * Subscribers: search indexing, notification (listing is live).
 */
export class ListingPublished extends BaseDomainEvent {
  readonly eventType = 'listing.listing.published';

  readonly sellerId:    string;
  readonly gameCode:    string;
  readonly productType: ProductType;
  readonly title:       string;
  readonly price:       number;
  readonly currency:    string;
  readonly quantity:    number;
  readonly publishedAt: Date;

  constructor(payload: {
    listingId:   string;
    sellerId:    string;
    gameCode:    string;
    productType: ProductType;
    title:       string;
    price:       number;
    currency:    string;
    quantity:    number;
    publishedAt: Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId    = payload.sellerId;
    this.gameCode    = payload.gameCode;
    this.productType = payload.productType;
    this.title       = payload.title;
    this.price       = payload.price;
    this.currency    = payload.currency;
    this.quantity    = payload.quantity;
    this.publishedAt = payload.publishedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a Listing's quantity reaches zero (ACTIVE → SOLD_OUT).
 *
 * Subscribers: search indexing (mark unavailable), seller notification.
 */
export class ListingSoldOut extends BaseDomainEvent {
  readonly eventType = 'listing.listing.sold_out';

  readonly sellerId:  string;
  readonly soldOutAt: Date;

  constructor(payload: {
    listingId:  string;
    sellerId:   string;
    soldOutAt:  Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId  = payload.sellerId;
    this.soldOutAt = payload.soldOutAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a seller restocks a listing (SOLD_OUT → ACTIVE).
 *
 * Subscribers: search indexing (mark available again), notify watchers.
 */
export class ListingRestocked extends BaseDomainEvent {
  readonly eventType = 'listing.listing.restocked';

  readonly sellerId:    string;
  readonly newQuantity: number;
  readonly restockedAt: Date;

  constructor(payload: {
    listingId:   string;
    sellerId:    string;
    newQuantity: number;
    restockedAt: Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId    = payload.sellerId;
    this.newQuantity = payload.newQuantity;
    this.restockedAt = payload.restockedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a Listing is suspended by risk review or admin action.
 * (ACTIVE → SUSPENDED)
 *
 * Subscribers: seller notification, search indexing (remove from results).
 */
export class ListingSuspended extends BaseDomainEvent {
  readonly eventType = 'listing.listing.suspended';

  readonly sellerId:    string;
  readonly reason:      string;
  readonly suspendedAt: Date;

  constructor(payload: {
    listingId:   string;
    sellerId:    string;
    reason:      string;
    suspendedAt: Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId    = payload.sellerId;
    this.reason      = payload.reason;
    this.suspendedAt = payload.suspendedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a suspended Listing is restored to ACTIVE by an admin.
 * (SUSPENDED → ACTIVE)
 *
 * Subscribers: seller notification, search indexing (re-add to results).
 */
export class ListingRestored extends BaseDomainEvent {
  readonly eventType = 'listing.listing.restored';

  readonly sellerId:   string;
  readonly restoredAt: Date;

  constructor(payload: {
    listingId:   string;
    sellerId:    string;
    restoredAt:  Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId   = payload.sellerId;
    this.restoredAt = payload.restoredAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a Listing is permanently closed (any non-terminal → CLOSED).
 *
 * Subscribers: search indexing (remove), audit log.
 */
export class ListingClosed extends BaseDomainEvent {
  readonly eventType = 'listing.listing.closed';

  readonly sellerId:         string;
  readonly closedFromStatus: ListingStatus;
  readonly reason:           string;
  readonly closedAt:         Date;

  constructor(payload: {
    listingId:        string;
    sellerId:         string;
    closedFromStatus: ListingStatus;
    reason:           string;
    closedAt:         Date;
    correlationId:    string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId         = payload.sellerId;
    this.closedFromStatus = payload.closedFromStatus;
    this.reason           = payload.reason;
    this.closedAt         = payload.closedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the seller updates the price of an ACTIVE or DRAFT listing.
 *
 * Subscribers: search indexing (update price field).
 */
export class ListingPriceUpdated extends BaseDomainEvent {
  readonly eventType = 'listing.listing.price_updated';

  readonly sellerId:  string;
  readonly oldPrice:  number;
  readonly newPrice:  number;
  readonly currency:  string;
  readonly updatedAt: Date;

  constructor(payload: {
    listingId:  string;
    sellerId:   string;
    oldPrice:   number;
    newPrice:   number;
    currency:   string;
    updatedAt:  Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId  = payload.sellerId;
    this.oldPrice  = payload.oldPrice;
    this.newPrice  = payload.newPrice;
    this.currency  = payload.currency;
    this.updatedAt = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the seller updates the title of an ACTIVE or DRAFT listing.
 *
 * Subscribers: search indexing (update title field), seller dashboard.
 */
export class ListingTitleUpdated extends BaseDomainEvent {
  readonly eventType = 'listing.listing.title_updated';

  readonly sellerId:  string;
  readonly oldTitle:  string;
  readonly newTitle:  string;
  readonly updatedAt: Date;

  constructor(payload: {
    listingId:    string;
    sellerId:     string;
    oldTitle:     string;
    newTitle:     string;
    updatedAt:    Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId  = payload.sellerId;
    this.oldTitle  = payload.oldTitle;
    this.newTitle  = payload.newTitle;
    this.updatedAt = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the seller sets a new absolute quantity on an ACTIVE or DRAFT listing.
 *
 * This event represents a seller-initiated inventory correction (absolute set),
 * as opposed to `ListingRestocked` (incremental add) or the implicit quantity
 * decrement that accompanies a purchase.
 *
 * Subscribers: search indexing (update availability), seller dashboard.
 */
export class ListingQuantityUpdated extends BaseDomainEvent {
  readonly eventType = 'listing.listing.quantity_updated';

  readonly sellerId:    string;
  readonly oldQuantity: number;
  readonly newQuantity: number;
  readonly updatedAt:   Date;

  constructor(payload: {
    listingId:    string;
    sellerId:     string;
    oldQuantity:  number;
    newQuantity:  number;
    updatedAt:    Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId    = payload.sellerId;
    this.oldQuantity = payload.oldQuantity;
    this.newQuantity = payload.newQuantity;
    this.updatedAt   = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Attribute events
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when the entire attribute collection of a listing is replaced.
 *
 * Subscribers: search indexing (re-index all attributes), audit log.
 */
export class ListingAttributesSet extends BaseDomainEvent {
  readonly eventType = 'listing.attribute.set';

  readonly sellerId:   string;
  readonly attributes: readonly ProductAttributeSnapshot[];
  readonly updatedAt:  Date;

  constructor(payload: {
    listingId:     string;
    sellerId:      string;
    attributes:    readonly ProductAttributeSnapshot[];
    updatedAt:     Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId   = payload.sellerId;
    this.attributes = payload.attributes;
    this.updatedAt  = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a single attribute is added or replaced on a listing.
 *
 * `oldValue` is null when the attribute is brand-new.
 *
 * Subscribers: search indexing (partial attribute update), audit log.
 */
export class ListingAttributeUpdated extends BaseDomainEvent {
  readonly eventType = 'listing.attribute.updated';

  readonly sellerId: string;
  readonly key:      string;
  readonly oldValue: ProductAttributeSnapshot | null;
  readonly newValue: ProductAttributeSnapshot;
  readonly updatedAt: Date;

  constructor(payload: {
    listingId:     string;
    sellerId:      string;
    key:           string;
    oldValue:      ProductAttributeSnapshot | null;
    newValue:      ProductAttributeSnapshot;
    updatedAt:     Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId  = payload.sellerId;
    this.key       = payload.key;
    this.oldValue  = payload.oldValue;
    this.newValue  = payload.newValue;
    this.updatedAt = payload.updatedAt;
  }
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when a single attribute is removed from a listing.
 *
 * Subscribers: search indexing (remove attribute from index), audit log.
 */
export class ListingAttributeRemoved extends BaseDomainEvent {
  readonly eventType = 'listing.attribute.removed';

  readonly sellerId:     string;
  readonly key:          string;
  readonly removedValue: ProductAttributeSnapshot;
  readonly updatedAt:    Date;

  constructor(payload: {
    listingId:     string;
    sellerId:      string;
    key:           string;
    removedValue:  ProductAttributeSnapshot;
    updatedAt:     Date;
    correlationId: string;
  }) {
    super(payload.listingId, payload.correlationId);
    this.sellerId     = payload.sellerId;
    this.key          = payload.key;
    this.removedValue = payload.removedValue;
    this.updatedAt    = payload.updatedAt;
  }
}
