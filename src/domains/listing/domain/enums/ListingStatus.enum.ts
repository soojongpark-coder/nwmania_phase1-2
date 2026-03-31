/**
 * ListingStatus — lifecycle states for a Listing aggregate.
 *
 * ─── State machine ────────────────────────────────────────────────────────────
 *
 *   DRAFT
 *     │  publish()         — seller publishes with quantity > 0
 *     ├──────────────► ACTIVE
 *     │                 │  decreaseQuantity() reaches 0
 *     │                 ├──────────────────────────────► SOLD_OUT
 *     │                 │                                    │  restock()
 *     │                 │◄───────────────────────────────────┘
 *     │                 │  suspend()         — risk / admin action
 *     │                 ├──────────────► SUSPENDED
 *     │                 │                    │  restore()
 *     │                 │◄───────────────────┘
 *     │                 │  close()
 *     │                 ├──────────────► CLOSED  (terminal)
 *     │  close()
 *     └──────────────► CLOSED  (terminal)
 *
 * ─── Rules ────────────────────────────────────────────────────────────────────
 *
 *   - A listing in DRAFT is visible only to its seller.
 *   - A listing in ACTIVE can be browsed and purchased.
 *   - A listing in SOLD_OUT is visible but not purchasable.
 *   - A listing in SUSPENDED is hidden from buyers; the seller is notified.
 *   - CLOSED is terminal — no further transitions are permitted.
 *   - Price and title can only be edited in DRAFT or ACTIVE.
 */
export enum ListingStatus {
  /** Newly created — not yet visible to buyers. */
  DRAFT     = 'DRAFT',

  /** Published and available for purchase. */
  ACTIVE    = 'ACTIVE',

  /**
   * Quantity reached zero. Visible to buyers but not purchasable.
   * Transitions back to ACTIVE when the seller restocks.
   */
  SOLD_OUT  = 'SOLD_OUT',

  /**
   * Blocked by a risk flag or admin action. Hidden from buyers.
   * Can be restored to ACTIVE by an admin.
   */
  SUSPENDED = 'SUSPENDED',

  /**
   * Terminal. Seller has removed the listing or it was administratively closed.
   * No further transitions are permitted.
   */
  CLOSED    = 'CLOSED',
}

/** The only terminal status for a Listing. */
export const TERMINAL_LISTING_STATUSES = new Set<ListingStatus>([
  ListingStatus.CLOSED,
]);

/**
 * Statuses from which the seller or an admin can edit price or title.
 * A SUSPENDED or SOLD_OUT listing cannot be edited until restored/restocked.
 */
export const EDITABLE_LISTING_STATUSES = new Set<ListingStatus>([
  ListingStatus.DRAFT,
  ListingStatus.ACTIVE,
]);
