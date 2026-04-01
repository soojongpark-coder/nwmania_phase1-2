import {
  toAccountListingDetail,
  AccountListingDetailReadModel,
}                                  from './AccountListingDetailReadModel';
import { Listing }                 from '../../domains/listing/domain/entities/Listing.entity';
import { AccountListing }          from '../../domains/listing/domain/entities/AccountListing.entity';
import { ProductType }             from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }           from '../../domains/listing/domain/enums/ListingStatus.enum';
import { AccountStatus }           from '../../domains/listing/domain/enums/AccountStatus.enum';
import { ProductAttribute }        from '../../domains/listing/domain/value-objects/ProductAttribute.vo';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORRELATION = 'test-corr';

function makeActiveListing(): Listing {
  const listing = Listing.create({
    sellerId:      'usr_seller',
    gameCode:      'maplestory',
    productType:   ProductType.GAME_ACCOUNT,
    title:         'MapleStory Account Lv275',
    price:         500_000,
    currency:      'KRW',
    quantity:      1,
    correlationId: CORRELATION,
  });
  listing.publish(CORRELATION);
  listing.pullDomainEvents();
  return listing;
}

function makeDraftListing(): Listing {
  const listing = Listing.create({
    sellerId:      'usr_seller',
    gameCode:      'maplestory',
    productType:   ProductType.GAME_ACCOUNT,
    title:         'Draft Account',
    price:         100_000,
    currency:      'KRW',
    quantity:      1,
    correlationId: CORRELATION,
  });
  listing.pullDomainEvents();
  return listing;
}

function makeAccountListing(
  listingId: string,
  attrs: ProductAttribute[] = [
    ProductAttribute.number('level', 275),
    ProductAttribute.string('server_name', 'Bera'),
    ProductAttribute.string('job_class', 'Adele'),
  ],
): AccountListing {
  const al = AccountListing.create({
    listingId,
    sellerId:      'usr_seller',
    gameCode:      'maplestory',
    attributes:    attrs,
    correlationId: CORRELATION,
  });
  al.pullDomainEvents();
  return al;
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('AccountListingDetailReadModel', () => {
  describe('toAccountListingDetail()', () => {
    // ─── Listing section ──────────────────────────────────────────────────

    it('maps listing base fields correctly', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      const detail  = toAccountListingDetail(listing, al);

      expect(detail.listing.listingId).toBe(listing.id.value);
      expect(detail.listing.sellerId).toBe('usr_seller');
      expect(detail.listing.gameCode).toBe('maplestory');
      expect(detail.listing.productType).toBe(ProductType.GAME_ACCOUNT);
      expect(detail.listing.title).toBe('MapleStory Account Lv275');
      expect(detail.listing.price).toBe(500_000);
      expect(detail.listing.currency).toBe('KRW');
      expect(detail.listing.quantity).toBe(1);
      expect(detail.listing.status).toBe(ListingStatus.ACTIVE);
      expect(detail.listing.isPurchasable).toBe(true);
      expect(detail.listing.isTerminal).toBe(false);
    });

    it('formats timestamps as ISO 8601 strings', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      const detail  = toAccountListingDetail(listing, al);

      expect(detail.listing.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(detail.listing.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(detail.account.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(detail.account.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    // ─── Account section ──────────────────────────────────────────────────

    it('maps account fields correctly', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      const detail  = toAccountListingDetail(listing, al);

      expect(detail.account.accountListingId).toBe(al.id.value);
      expect(detail.account.accountStatus).toBe(AccountStatus.PENDING_VERIFICATION);
      expect(detail.account.isVerified).toBe(false);
      expect(detail.account.isTerminal).toBe(false);
      expect(detail.account.flagReason).toBeNull();
      expect(detail.account.revokeReason).toBeNull();
    });

    it('reflects verified status', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.account.accountStatus).toBe(AccountStatus.VERIFIED);
      expect(detail.account.isVerified).toBe(true);
    });

    it('reflects flagged status with reason', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.flag('suspicious activity', CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.account.accountStatus).toBe(AccountStatus.FLAGGED);
      expect(detail.account.flagReason).toBe('suspicious activity');
    });

    it('reflects revoked status with reason', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.revoke('confirmed fraud', CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.account.accountStatus).toBe(AccountStatus.REVOKED);
      expect(detail.account.isTerminal).toBe(true);
      expect(detail.account.revokeReason).toBe('confirmed fraud');
    });

    // ─── Attributes section ───────────────────────────────────────────────

    it('maps attributes as a flat record', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      const detail  = toAccountListingDetail(listing, al);

      expect(detail.attributes['level']).toEqual({ type: 'NUMBER', value: 275 });
      expect(detail.attributes['server_name']).toEqual({ type: 'STRING', value: 'Bera' });
      expect(detail.attributes['job_class']).toEqual({ type: 'STRING', value: 'Adele' });
    });

    it('returns empty attributes when account has none', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value, []);
      const detail  = toAccountListingDetail(listing, al);

      expect(detail.attributes).toEqual({});
    });

    it('handles boolean and string list attributes', () => {
      const listing = makeActiveListing();
      const al = makeAccountListing(listing.id.value, [
        ProductAttribute.number('level', 200),
        ProductAttribute.string('server_name', 'Reboot'),
        ProductAttribute.string('job_class', 'Kanna'),
        ProductAttribute.boolean('is_premium', true),
        ProductAttribute.stringList('notable_items', ['Genesis Weapon']),
      ]);
      const detail = toAccountListingDetail(listing, al);

      expect(detail.attributes['is_premium']).toEqual({ type: 'BOOLEAN', value: true });
      expect(detail.attributes['notable_items']).toEqual({
        type: 'STRING_LIST',
        value: ['Genesis Weapon'],
      });
    });

    // ─── Tradeable flag ───────────────────────────────────────────────────

    it('tradeable is true when listing ACTIVE and account VERIFIED', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.tradeable).toBe(true);
    });

    it('tradeable is false when listing ACTIVE but account PENDING', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      // account is still PENDING_VERIFICATION

      const detail = toAccountListingDetail(listing, al);
      expect(detail.tradeable).toBe(false);
    });

    it('tradeable is false when listing DRAFT but account VERIFIED', () => {
      const listing = makeDraftListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.tradeable).toBe(false);
    });

    it('tradeable is false when both ACTIVE and FLAGGED', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.flag('review needed', CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.tradeable).toBe(false);
    });

    it('tradeable is false when account is REVOKED', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      al.verify(CORRELATION);
      al.revoke('fraud', CORRELATION);
      al.pullDomainEvents();

      const detail = toAccountListingDetail(listing, al);
      expect(detail.tradeable).toBe(false);
    });

    // ─── No domain leakage ────────────────────────────────────────────────

    it('contains no domain entities or aggregate instances', () => {
      const listing = makeActiveListing();
      const al      = makeAccountListing(listing.id.value);
      const detail  = toAccountListingDetail(listing, al);

      // The detail should be a plain object — JSON-serialisable.
      const json = JSON.stringify(detail);
      const parsed = JSON.parse(json);
      expect(parsed.listing.listingId).toBe(detail.listing.listingId);
      expect(parsed.tradeable).toBe(detail.tradeable);
    });
  });
});
