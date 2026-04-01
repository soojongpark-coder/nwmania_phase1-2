import { InMemoryListingSearchQueryService } from './InMemoryListingSearchQueryService';
import { AttributeFilterOperator }           from './AttributeFilter';
import { ListingSearchCriteria }             from './ListingSearchCriteria';
import { Listing, ListingSnapshot }          from '../../domains/listing/domain/entities/Listing.entity';
import { ProductType }                       from '../../domains/listing/domain/enums/ProductType.enum';
import { ListingStatus }                     from '../../domains/listing/domain/enums/ListingStatus.enum';
import { ProductAttribute }                  from '../../domains/listing/domain/value-objects/ProductAttribute.vo';

// ─── Helpers ────────────────────────────────────────────────────────────────

const CORRELATION = 'test-corr';

let snapshotStore: ListingSnapshot[];

function makeService(): InMemoryListingSearchQueryService {
  return new InMemoryListingSearchQueryService(() => snapshotStore);
}

let idCounter = 0;

function seedListing(overrides: {
  gameCode?: string;
  productType?: ProductType;
  sellerId?: string;
  title?: string;
  price?: number;
  currency?: string;
  quantity?: number;
  attributes?: ProductAttribute[];
} = {}): void {
  idCounter++;
  const listing = Listing.create({
    sellerId:      overrides.sellerId ?? 'usr_seller',
    gameCode:      overrides.gameCode ?? 'maplestory',
    productType:   overrides.productType ?? ProductType.GAME_ACCOUNT,
    title:         overrides.title ?? `Listing #${idCounter}`,
    price:         overrides.price ?? 100_000,
    currency:      overrides.currency ?? 'KRW',
    quantity:      overrides.quantity ?? 1,
    attributes:    overrides.attributes,
    correlationId: CORRELATION,
  });
  listing.publish(CORRELATION);
  listing.pullDomainEvents();
  snapshotStore.push(listing.toSnapshot());
}

beforeEach(() => {
  snapshotStore = [];
  idCounter = 0;
});

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('InMemoryListingSearchQueryService', () => {
  // ─── Empty store ────────────────────────────────────────────────────────

  describe('empty store', () => {
    it('returns empty results with total 0', async () => {
      const service = makeService();
      const result = await service.search({});
      expect(result.isSuccess).toBe(true);
      expect(result.value.items).toEqual([]);
      expect(result.value.total).toBe(0);
    });
  });

  // ─── Base filters ──────────────────────────────────────────────────────

  describe('base filters', () => {
    it('filters by gameCode (case-insensitive)', async () => {
      seedListing({ gameCode: 'maplestory' });
      seedListing({ gameCode: 'lineage_m' });
      seedListing({ gameCode: 'MapleStory' }); // different case

      const result = await makeService().search({ gameCode: 'MAPLESTORY' });
      expect(result.value.total).toBe(2);
    });

    it('filters by productType', async () => {
      seedListing({ productType: ProductType.GAME_ACCOUNT });
      seedListing({ productType: ProductType.GAME_ITEM });

      const result = await makeService().search({ productType: ProductType.GAME_ACCOUNT });
      expect(result.value.total).toBe(1);
    });

    it('filters by sellerId', async () => {
      seedListing({ sellerId: 'usr_a' });
      seedListing({ sellerId: 'usr_b' });

      const result = await makeService().search({ sellerId: 'usr_a' });
      expect(result.value.total).toBe(1);
      expect(result.value.items[0].sellerId).toBe('usr_a');
    });

    it('filters by price range', async () => {
      seedListing({ price: 50_000 });
      seedListing({ price: 100_000 });
      seedListing({ price: 200_000 });

      const result = await makeService().search({ minPrice: 80_000, maxPrice: 150_000 });
      expect(result.value.total).toBe(1);
      expect(result.value.items[0].price).toBe(100_000);
    });

    it('combines multiple base filters with AND', async () => {
      seedListing({ gameCode: 'maplestory', productType: ProductType.GAME_ACCOUNT, price: 100_000 });
      seedListing({ gameCode: 'maplestory', productType: ProductType.GAME_ITEM, price: 100_000 });
      seedListing({ gameCode: 'lineage_m',  productType: ProductType.GAME_ACCOUNT, price: 100_000 });

      const result = await makeService().search({
        gameCode: 'maplestory',
        productType: ProductType.GAME_ACCOUNT,
      });
      expect(result.value.total).toBe(1);
    });
  });

  // ─── Attribute filters — EQ ───────────────────────────────────────────

  describe('attribute filter — EQ', () => {
    it('matches exact string attribute', async () => {
      seedListing({ attributes: [ProductAttribute.string('server_name', 'Bera')] });
      seedListing({ attributes: [ProductAttribute.string('server_name', 'Scania')] });

      const result = await makeService().search({
        attributeFilters: [
          { key: 'server_name', operator: AttributeFilterOperator.EQ, value: 'Bera' },
        ],
      });
      expect(result.value.total).toBe(1);
    });

    it('matches exact number attribute', async () => {
      seedListing({ attributes: [ProductAttribute.number('level', 80)] });
      seedListing({ attributes: [ProductAttribute.number('level', 200)] });

      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.EQ, value: 200 },
        ],
      });
      expect(result.value.total).toBe(1);
    });

    it('matches exact boolean attribute', async () => {
      seedListing({ attributes: [ProductAttribute.boolean('has_pet', true)] });
      seedListing({ attributes: [ProductAttribute.boolean('has_pet', false)] });

      const result = await makeService().search({
        attributeFilters: [
          { key: 'has_pet', operator: AttributeFilterOperator.EQ, value: true },
        ],
      });
      expect(result.value.total).toBe(1);
    });
  });

  // ─── Attribute filters — numeric range ────────────────────────────────

  describe('attribute filter — numeric range', () => {
    beforeEach(() => {
      seedListing({ attributes: [ProductAttribute.number('level', 50)] });
      seedListing({ attributes: [ProductAttribute.number('level', 80)] });
      seedListing({ attributes: [ProductAttribute.number('level', 200)] });
    });

    it('GTE filters correctly', async () => {
      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.GTE, value: 80 },
        ],
      });
      expect(result.value.total).toBe(2);
    });

    it('GT filters correctly', async () => {
      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.GT, value: 80 },
        ],
      });
      expect(result.value.total).toBe(1);
      expect(result.value.items[0].attributes['level'].value).toBe(200);
    });

    it('LTE filters correctly', async () => {
      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.LTE, value: 80 },
        ],
      });
      expect(result.value.total).toBe(2);
    });

    it('LT filters correctly', async () => {
      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.LT, value: 80 },
        ],
      });
      expect(result.value.total).toBe(1);
    });

    it('combines GTE and LTE for a range', async () => {
      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.GTE, value: 60 },
          { key: 'level', operator: AttributeFilterOperator.LTE, value: 100 },
        ],
      });
      expect(result.value.total).toBe(1);
      expect(result.value.items[0].attributes['level'].value).toBe(80);
    });
  });

  // ─── Attribute filters — IN ───────────────────────────────────────────

  describe('attribute filter — IN', () => {
    it('matches when value is in the given set', async () => {
      seedListing({ attributes: [ProductAttribute.string('server_name', 'Bera')] });
      seedListing({ attributes: [ProductAttribute.string('server_name', 'Scania')] });
      seedListing({ attributes: [ProductAttribute.string('server_name', 'Reboot')] });

      const result = await makeService().search({
        attributeFilters: [
          { key: 'server_name', operator: AttributeFilterOperator.IN, value: ['Bera', 'Scania'] },
        ],
      });
      expect(result.value.total).toBe(2);
    });
  });

  // ─── Attribute filters — CONTAINS ─────────────────────────────────────

  describe('attribute filter — CONTAINS', () => {
    it('matches when string list contains the element', async () => {
      seedListing({ attributes: [ProductAttribute.stringList('skills', ['Heal', 'Buff'])] });
      seedListing({ attributes: [ProductAttribute.stringList('skills', ['Fireball', 'Teleport'])] });

      const result = await makeService().search({
        attributeFilters: [
          { key: 'skills', operator: AttributeFilterOperator.CONTAINS, value: 'Heal' },
        ],
      });
      expect(result.value.total).toBe(1);
    });
  });

  // ─── Missing attribute ────────────────────────────────────────────────

  describe('missing attribute', () => {
    it('excludes listings that lack the filtered attribute', async () => {
      seedListing({ attributes: [ProductAttribute.number('level', 80)] });
      seedListing({}); // no attributes

      const result = await makeService().search({
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.GTE, value: 1 },
        ],
      });
      expect(result.value.total).toBe(1);
    });
  });

  // ─── Combined base + attribute filters ────────────────────────────────

  describe('combined base + attribute filters', () => {
    it('applies both base and attribute filters with AND', async () => {
      seedListing({ gameCode: 'maplestory', attributes: [ProductAttribute.number('level', 200)] });
      seedListing({ gameCode: 'maplestory', attributes: [ProductAttribute.number('level', 50)] });
      seedListing({ gameCode: 'lineage_m',  attributes: [ProductAttribute.number('level', 200)] });

      const result = await makeService().search({
        gameCode: 'maplestory',
        attributeFilters: [
          { key: 'level', operator: AttributeFilterOperator.GTE, value: 100 },
        ],
      });
      expect(result.value.total).toBe(1);
      expect(result.value.items[0].gameCode).toBe('maplestory');
      expect(result.value.items[0].attributes['level'].value).toBe(200);
    });
  });

  // ─── Pagination ───────────────────────────────────────────────────────

  describe('pagination', () => {
    beforeEach(() => {
      for (let i = 0; i < 5; i++) {
        seedListing({ title: `Listing ${i}` });
      }
    });

    it('applies limit', async () => {
      const result = await makeService().search({ limit: 2 });
      expect(result.value.items).toHaveLength(2);
      expect(result.value.total).toBe(5);
      expect(result.value.limit).toBe(2);
    });

    it('applies offset', async () => {
      const result = await makeService().search({ limit: 2, offset: 3 });
      expect(result.value.items).toHaveLength(2);
      expect(result.value.offset).toBe(3);
    });

    it('defaults limit to 20', async () => {
      const result = await makeService().search({});
      expect(result.value.limit).toBe(20);
    });

    it('caps limit at MAX_SEARCH_LIMIT (100)', async () => {
      const result = await makeService().search({ limit: 999 });
      expect(result.value.limit).toBe(100);
    });
  });

  // ─── Result item shape ────────────────────────────────────────────────

  describe('result item shape', () => {
    it('includes all standard listing fields', async () => {
      seedListing({
        gameCode: 'maplestory',
        productType: ProductType.GAME_ACCOUNT,
        title: 'My Account',
        price: 500_000,
        attributes: [
          ProductAttribute.number('level', 275),
          ProductAttribute.string('server_name', 'Bera'),
        ],
      });

      const result = await makeService().search({});
      const item = result.value.items[0];

      expect(item.listingId).toBeTruthy();
      expect(item.sellerId).toBe('usr_seller');
      expect(item.gameCode).toBe('maplestory');
      expect(item.productType).toBe(ProductType.GAME_ACCOUNT);
      expect(item.title).toBe('My Account');
      expect(item.price).toBe(500_000);
      expect(item.currency).toBe('KRW');
      expect(item.quantity).toBe(1);
      expect(item.status).toBe(ListingStatus.ACTIVE);
      expect(item.isPurchasable).toBe(true);
      expect(item.isTerminal).toBe(false);
      expect(item.createdAt).toBeTruthy();
      expect(item.updatedAt).toBeTruthy();
    });

    it('includes attributes as a flat map', async () => {
      seedListing({
        attributes: [
          ProductAttribute.number('level', 275),
          ProductAttribute.string('server_name', 'Bera'),
          ProductAttribute.boolean('has_pet', true),
        ],
      });

      const result = await makeService().search({});
      const attrs = result.value.items[0].attributes;

      expect(attrs['level']).toEqual({ type: 'NUMBER', value: 275 });
      expect(attrs['server_name']).toEqual({ type: 'STRING', value: 'Bera' });
      expect(attrs['has_pet']).toEqual({ type: 'BOOLEAN', value: true });
    });

    it('returns empty attributes object for listings without attributes', async () => {
      seedListing({});
      const result = await makeService().search({});
      expect(result.value.items[0].attributes).toEqual({});
    });
  });

  // ─── Ordering ─────────────────────────────────────────────────────────

  describe('ordering', () => {
    it('returns results ordered by createdAt DESC', async () => {
      // Manually set distinct createdAt timestamps via snapshot manipulation.
      seedListing({ title: 'First' });
      seedListing({ title: 'Second' });
      seedListing({ title: 'Third' });

      // Force distinct timestamps: First = oldest, Third = newest.
      const now = Date.now();
      snapshotStore[0] = { ...snapshotStore[0], createdAt: new Date(now - 2000) };
      snapshotStore[1] = { ...snapshotStore[1], createdAt: new Date(now - 1000) };
      snapshotStore[2] = { ...snapshotStore[2], createdAt: new Date(now) };

      const result = await makeService().search({});
      // Most recent first.
      expect(result.value.items[0].title).toBe('Third');
      expect(result.value.items[2].title).toBe('First');
    });
  });
});
