import { toListingDetailView }  from './ListingDetailView';
import { Listing }             from '../../domains/listing/domain/entities/Listing.entity';
import { ProductType }         from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }       from '../../domains/listing/domain/enums/ListingStatus.enum';
import { ProductAttribute }    from '../../domains/listing/domain/value-objects/ProductAttribute.vo';

const CORR = 'test';

function makeActiveListing(attrs: ProductAttribute[] = []): Listing {
  const listing = Listing.create({
    sellerId: 'usr_seller', gameCode: 'maplestory',
    productType: ProductType.GAME_ACCOUNT, title: 'Test Account',
    price: 500_000, currency: 'KRW', quantity: 1,
    attributes: attrs, correlationId: CORR,
  });
  listing.publish(CORR);
  listing.pullDomainEvents();
  return listing;
}

describe('ListingDetailView', () => {
  describe('toListingDetailView()', () => {
    it('maps core fields', () => {
      const listing = makeActiveListing();
      const view = toListingDetailView(listing);

      expect(view.listingId).toBe(listing.id.value);
      expect(view.sellerId).toBe('usr_seller');
      expect(view.gameCode).toBe('maplestory');
      expect(view.productType).toBe(ProductType.GAME_ACCOUNT);
      expect(view.title).toBe('Test Account');
      expect(view.price).toBe(500_000);
      expect(view.currency).toBe('KRW');
      expect(view.quantity).toBe(1);
      expect(view.status).toBe(ListingStatus.ACTIVE);
      expect(view.isPurchasable).toBe(true);
      expect(view.isTerminal).toBe(false);
    });

    it('includes attributes', () => {
      const listing = makeActiveListing([
        ProductAttribute.number('level', 275),
        ProductAttribute.string('server_name', 'Bera'),
      ]);
      const view = toListingDetailView(listing);

      expect(view.attributes).toHaveLength(2);
      expect(view.attributeCount).toBe(2);
      expect(view.attributes[0].key).toBeTruthy();
      expect(view.attributes[0].type).toBeTruthy();
    });

    it('returns empty attributes for listing without them', () => {
      const view = toListingDetailView(makeActiveListing());
      expect(view.attributes).toEqual([]);
      expect(view.attributeCount).toBe(0);
    });

    it('formats timestamps as ISO 8601', () => {
      const view = toListingDetailView(makeActiveListing());
      expect(view.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(view.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('is JSON-serialisable (no domain entities)', () => {
      const view = toListingDetailView(makeActiveListing([
        ProductAttribute.boolean('is_premium', true),
      ]));
      const json = JSON.parse(JSON.stringify(view));
      expect(json.listingId).toBe(view.listingId);
      expect(json.attributes[0].key).toBe('is_premium');
    });
  });
});
