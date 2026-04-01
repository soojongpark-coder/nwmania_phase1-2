import { ProductType }        from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }      from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AccountStatus }      from '../../domains/listing/domain/enums/AccountStatus.enum';
import { AttributeValueType } from '../../domains/listing/domain/enums/AttributeValueType.enum';
import { Listing }            from '../../domains/listing/domain/entities/Listing.entity';
import { AccountListing }     from '../../domains/listing/domain/entities/AccountListing.entity';

// ─── Attribute entry ────────────────────────────────────────────────────────

/**
 * Flat attribute entry carrying type information for correct rendering.
 * Reusable across detail views, search results, and admin panels.
 */
export interface AccountAttributeEntry {
  readonly type:  AttributeValueType;
  readonly value: string | number | boolean | readonly string[];
}

// ─── Detail read model ──────────────────────────────────────────────────────

/**
 * AccountListingDetailReadModel — combined view of a Listing + its
 * AccountListing for detail pages, admin inspection, and search result
 * enrichment.
 *
 * Aggregates data from two aggregates (Listing and AccountListing) into
 * a single flat, read-only DTO. No domain entities or value objects leak
 * into this model.
 *
 * ─── Sections ─────────────────────────────────────────────────────────────────
 *
 *   listing.*    — base listing fields (product, price, availability)
 *   account.*    — account verification lifecycle fields
 *   attributes   — merged attribute map from the AccountListing
 *   tradeable    — composite flag: listing ACTIVE + account VERIFIED
 */
export interface AccountListingDetailReadModel {
  // ─── Listing base ───────────────────────────────────────────────────────

  readonly listing: {
    readonly listingId:     string;
    readonly sellerId:      string;
    readonly gameCode:      string;
    readonly productType:   ProductType;
    readonly title:         string;
    readonly price:         number;
    readonly currency:      string;
    readonly quantity:      number;
    readonly status:        ListingStatus;
    readonly isTerminal:    boolean;
    readonly isPurchasable: boolean;
    readonly createdAt:     string;
    readonly updatedAt:     string;
  };

  // ─── Account verification ───────────────────────────────────────────────

  readonly account: {
    readonly accountListingId: string;
    readonly accountStatus:    AccountStatus;
    readonly isVerified:       boolean;
    readonly isTerminal:       boolean;
    readonly flagReason:       string | null;
    readonly revokeReason:     string | null;
    readonly createdAt:        string;
    readonly updatedAt:        string;
  };

  // ─── Attributes ─────────────────────────────────────────────────────────

  /**
   * Account attributes as a flat map. Key is the attribute key string.
   * Sourced from the AccountListing aggregate.
   */
  readonly attributes: Readonly<Record<string, AccountAttributeEntry>>;

  // ─── Composite flags ────────────────────────────────────────────────────

  /**
   * True when the account listing is eligible for trade:
   *   - Listing status is ACTIVE
   *   - Account status is VERIFIED
   *
   * This cross-aggregate flag is computed here in the read model (not in
   * either aggregate) because it requires knowledge of both lifecycles.
   */
  readonly tradeable: boolean;
}

// ─── Projection helper ──────────────────────────────────────────────────────

/**
 * Project a Listing + AccountListing pair into a detail read model.
 *
 * Uses only public aggregate getters — never bypasses encapsulation.
 */
export function toAccountListingDetail(
  listing: Listing,
  accountListing: AccountListing,
): AccountListingDetailReadModel {
  // Build attribute map from account listing's attributes.
  const attributes: Record<string, AccountAttributeEntry> = {};
  for (const attr of accountListing.attributes.getAll()) {
    attributes[attr.key] = {
      type:  attr.type,
      value: attr.rawValue,
    };
  }

  return {
    listing: {
      listingId:     listing.id.value,
      sellerId:      listing.sellerId,
      gameCode:      listing.gameCode,
      productType:   listing.productType,
      title:         listing.title,
      price:         listing.price,
      currency:      listing.currency,
      quantity:      listing.quantity,
      status:        listing.status,
      isTerminal:    listing.isTerminal,
      isPurchasable: listing.status === ListingStatus.ACTIVE,
      createdAt:     listing.createdAt.toISOString(),
      updatedAt:     listing.updatedAt.toISOString(),
    },
    account: {
      accountListingId: accountListing.id.value,
      accountStatus:    accountListing.accountStatus,
      isVerified:       accountListing.isVerified,
      isTerminal:       accountListing.isTerminal,
      flagReason:       accountListing.flagReason,
      revokeReason:     accountListing.revokeReason,
      createdAt:        accountListing.createdAt.toISOString(),
      updatedAt:        accountListing.updatedAt.toISOString(),
    },
    attributes,
    tradeable:
      listing.status === ListingStatus.ACTIVE &&
      accountListing.isVerified,
  };
}
