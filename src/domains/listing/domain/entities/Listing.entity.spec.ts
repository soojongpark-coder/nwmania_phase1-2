import { Listing, CreateListingProps, ListingSnapshot } from './Listing.entity';
import { ListingStatus }        from '../enums/ListingStatus.enum';
import { ProductType }          from '../enums/ProductType.enum';
import { ListingCreated }       from '../events/ListingEvents';
import { ListingPublished }     from '../events/ListingEvents';
import { ListingSoldOut }       from '../events/ListingEvents';
import { ListingRestocked }     from '../events/ListingEvents';
import { ListingSuspended }     from '../events/ListingEvents';
import { ListingRestored }      from '../events/ListingEvents';
import { ListingClosed }        from '../events/ListingEvents';
import { ListingPriceUpdated }  from '../events/ListingEvents';
import {
  ListingAttributesSet,
  ListingAttributeUpdated,
  ListingAttributeRemoved,
} from '../events/ListingEvents';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';
import {
  InvalidListingTransitionException,
  ListingPublishWithZeroQuantityException,
  ListingNotActiveForPurchaseException,
  InsufficientListingQuantityException,
  ListingNotEditableException,
  AttributeNotFoundException,
} from '../exceptions/ListingExceptions';
import { ProductAttribute }            from '../value-objects/ProductAttribute.vo';
import { ProductAttributeCollection }  from '../models/ProductAttributeCollection';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const CORRELATION = 'test-correlation-id';

function makeProps(overrides: Partial<CreateListingProps> = {}): CreateListingProps {
  return {
    sellerId:      'usr_seller',
    gameCode:      'BNS',
    productType:   ProductType.GAME_ITEM,
    title:         'Moonwater Soul Shield x10',
    price:         50_000,
    currency:      'KRW',
    quantity:      5,
    correlationId: CORRELATION,
    ...overrides,
  };
}

function makeActiveListing(overrides: Partial<CreateListingProps> = {}): Listing {
  const listing = Listing.create(makeProps(overrides));
  listing.pullDomainEvents(); // clear creation event
  listing.publish(CORRELATION);
  listing.pullDomainEvents(); // clear publish event
  return listing;
}

// ─── Test suite ───────────────────────────────────────────────────────────────

describe('Listing entity', () => {

  // ─── Listing.create() ───────────────────────────────────────────────────────

  describe('create()', () => {
    it('creates a listing in DRAFT status', () => {
      const listing = Listing.create(makeProps());
      expect(listing.status).toBe(ListingStatus.DRAFT);
    });

    it('assigns the correct fields', () => {
      const listing = Listing.create(makeProps());
      expect(listing.sellerId).toBe('usr_seller');
      expect(listing.gameCode).toBe('BNS');
      expect(listing.productType).toBe(ProductType.GAME_ITEM);
      expect(listing.title).toBe('Moonwater Soul Shield x10');
      expect(listing.price).toBe(50_000);
      expect(listing.currency).toBe('KRW');
      expect(listing.quantity).toBe(5);
    });

    it('normalises currency to uppercase', () => {
      const listing = Listing.create(makeProps({ currency: 'krw' }));
      expect(listing.currency).toBe('KRW');
    });

    it('trims whitespace from title and gameCode', () => {
      const listing = Listing.create(makeProps({ title: '  My Item  ', gameCode: ' BNS ' }));
      expect(listing.title).toBe('My Item');
      expect(listing.gameCode).toBe('BNS');
    });

    it('assigns a generated UUID as id', () => {
      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      expect(Listing.create(makeProps()).id.value).toMatch(uuidPattern);
    });

    it('starts at version 0', () => {
      expect(Listing.create(makeProps()).version).toBe(0);
    });

    it('raises exactly one ListingCreated event', () => {
      const listing = Listing.create(makeProps());
      const events  = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingCreated);
    });

    it('ListingCreated event carries the correct payload', () => {
      const listing = Listing.create(makeProps());
      const event   = listing.pullDomainEvents()[0] as ListingCreated;
      expect(event.aggregateId).toBe(listing.id.value);
      expect(event.sellerId).toBe('usr_seller');
      expect(event.gameCode).toBe('BNS');
      expect(event.price).toBe(50_000);
      expect(event.currency).toBe('KRW');
      expect(event.quantity).toBe(5);
    });

    it('allows quantity of 0 on create (draft without stock)', () => {
      expect(() => Listing.create(makeProps({ quantity: 0 }))).not.toThrow();
    });

    // ─── Validation failures ───────────────────────────────────────────────

    it('throws if sellerId is empty', () => {
      expect(() => Listing.create(makeProps({ sellerId: '' }))).toThrow(DomainInvariantException);
    });

    it('throws if gameCode is empty', () => {
      expect(() => Listing.create(makeProps({ gameCode: '' }))).toThrow(DomainInvariantException);
    });

    it('throws if gameCode exceeds 50 characters', () => {
      expect(() => Listing.create(makeProps({ gameCode: 'G'.repeat(51) }))).toThrow(
        DomainInvariantException,
      );
    });

    it('throws if title is empty', () => {
      expect(() => Listing.create(makeProps({ title: '' }))).toThrow(DomainInvariantException);
    });

    it('throws if title exceeds 200 characters', () => {
      expect(() => Listing.create(makeProps({ title: 'A'.repeat(201) }))).toThrow(
        DomainInvariantException,
      );
    });

    it('throws if currency is empty', () => {
      expect(() => Listing.create(makeProps({ currency: '' }))).toThrow(DomainInvariantException);
    });

    it('throws if price is zero', () => {
      expect(() => Listing.create(makeProps({ price: 0 }))).toThrow(DomainInvariantException);
    });

    it('throws if price is negative', () => {
      expect(() => Listing.create(makeProps({ price: -1 }))).toThrow(DomainInvariantException);
    });

    it('throws if price is a float', () => {
      expect(() => Listing.create(makeProps({ price: 1.5 }))).toThrow(DomainInvariantException);
    });

    it('throws if quantity is negative', () => {
      expect(() => Listing.create(makeProps({ quantity: -1 }))).toThrow(DomainInvariantException);
    });

    it('throws if quantity is a float', () => {
      expect(() => Listing.create(makeProps({ quantity: 2.5 }))).toThrow(DomainInvariantException);
    });
  });

  // ─── Listing.reconstitute() ─────────────────────────────────────────────────

  describe('reconstitute()', () => {
    it('restores all fields from a snapshot without raising events', () => {
      const original  = Listing.create(makeProps());
      const snapshot  = original.toSnapshot();
      const restored  = Listing.reconstitute(snapshot);

      expect(restored.id.value).toBe(original.id.value);
      expect(restored.status).toBe(ListingStatus.DRAFT);
      expect(restored.sellerId).toBe('usr_seller');
      expect(restored.price).toBe(50_000);
      expect(restored.peekDomainEvents()).toHaveLength(0);
    });

    it('does NOT raise domain events on reconstitution', () => {
      const snap = Listing.create(makeProps()).toSnapshot();
      const listing = Listing.reconstitute(snap);
      expect(listing.pullDomainEvents()).toHaveLength(0);
    });
  });

  // ─── publish() ──────────────────────────────────────────────────────────────

  describe('publish()', () => {
    it('transitions DRAFT → ACTIVE', () => {
      const listing = Listing.create(makeProps());
      listing.pullDomainEvents();
      listing.publish(CORRELATION);
      expect(listing.status).toBe(ListingStatus.ACTIVE);
    });

    it('raises a ListingPublished event', () => {
      const listing = Listing.create(makeProps());
      listing.pullDomainEvents();
      listing.publish(CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingPublished);
    });

    it('ListingPublished event carries correct payload', () => {
      const listing = Listing.create(makeProps());
      listing.pullDomainEvents();
      listing.publish(CORRELATION);
      const event = listing.pullDomainEvents()[0] as ListingPublished;
      expect(event.aggregateId).toBe(listing.id.value);
      expect(event.sellerId).toBe('usr_seller');
      expect(event.quantity).toBe(5);
    });

    it('updates updatedAt', () => {
      const listing = Listing.create(makeProps());
      const beforePublish = listing.updatedAt;
      listing.pullDomainEvents();
      listing.publish(CORRELATION);
      expect(listing.updatedAt.getTime()).toBeGreaterThanOrEqual(beforePublish.getTime());
    });

    it('throws ListingPublishWithZeroQuantityException if quantity is 0', () => {
      const listing = Listing.create(makeProps({ quantity: 0 }));
      expect(() => listing.publish(CORRELATION)).toThrow(
        ListingPublishWithZeroQuantityException,
      );
    });

    it('throws InvalidListingTransitionException if already ACTIVE', () => {
      const listing = makeActiveListing();
      expect(() => listing.publish(CORRELATION)).toThrow(InvalidListingTransitionException);
    });

    it('throws InvalidListingTransitionException if CLOSED', () => {
      const listing = Listing.create(makeProps());
      listing.close('discard', CORRELATION);
      expect(() => listing.publish(CORRELATION)).toThrow(InvalidListingTransitionException);
    });
  });

  // ─── decreaseQuantity() ─────────────────────────────────────────────────────

  describe('decreaseQuantity()', () => {
    it('reduces the quantity by the given amount', () => {
      const listing = makeActiveListing({ quantity: 10 });
      listing.decreaseQuantity(3, CORRELATION);
      expect(listing.quantity).toBe(7);
    });

    it('does not raise an event when quantity remains > 0', () => {
      const listing = makeActiveListing({ quantity: 10 });
      listing.decreaseQuantity(3, CORRELATION);
      expect(listing.pullDomainEvents()).toHaveLength(0);
    });

    it('transitions to SOLD_OUT when quantity reaches exactly 0', () => {
      const listing = makeActiveListing({ quantity: 3 });
      listing.decreaseQuantity(3, CORRELATION);
      expect(listing.status).toBe(ListingStatus.SOLD_OUT);
      expect(listing.quantity).toBe(0);
    });

    it('raises a ListingSoldOut event when reaching 0', () => {
      const listing = makeActiveListing({ quantity: 2 });
      listing.decreaseQuantity(2, CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingSoldOut);
    });

    it('throws ListingNotActiveForPurchaseException when status is DRAFT', () => {
      const listing = Listing.create(makeProps());
      expect(() => listing.decreaseQuantity(1, CORRELATION)).toThrow(
        ListingNotActiveForPurchaseException,
      );
    });

    it('throws ListingNotActiveForPurchaseException when status is SOLD_OUT', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION);           // → SOLD_OUT
      listing.pullDomainEvents();
      expect(() => listing.decreaseQuantity(1, CORRELATION)).toThrow(
        ListingNotActiveForPurchaseException,
      );
    });

    it('throws ListingNotActiveForPurchaseException when status is SUSPENDED', () => {
      const listing = makeActiveListing();
      listing.suspend('risk flag', CORRELATION);
      expect(() => listing.decreaseQuantity(1, CORRELATION)).toThrow(
        ListingNotActiveForPurchaseException,
      );
    });

    it('throws InsufficientListingQuantityException when amount > quantity', () => {
      const listing = makeActiveListing({ quantity: 3 });
      expect(() => listing.decreaseQuantity(4, CORRELATION)).toThrow(
        InsufficientListingQuantityException,
      );
    });

    it('throws DomainInvariantException for amount of 0', () => {
      const listing = makeActiveListing();
      expect(() => listing.decreaseQuantity(0, CORRELATION)).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a negative amount', () => {
      const listing = makeActiveListing();
      expect(() => listing.decreaseQuantity(-1, CORRELATION)).toThrow(DomainInvariantException);
    });
  });

  // ─── restock() ──────────────────────────────────────────────────────────────

  describe('restock()', () => {
    it('increases quantity on an ACTIVE listing', () => {
      const listing = makeActiveListing({ quantity: 5 });
      listing.restock(3, CORRELATION);
      expect(listing.quantity).toBe(8);
      expect(listing.status).toBe(ListingStatus.ACTIVE);
    });

    it('transitions SOLD_OUT → ACTIVE and increases quantity', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION); // → SOLD_OUT
      listing.pullDomainEvents();
      listing.restock(5, CORRELATION);
      expect(listing.status).toBe(ListingStatus.ACTIVE);
      expect(listing.quantity).toBe(5);
    });

    it('raises a ListingRestocked event', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION);
      listing.pullDomainEvents();
      listing.restock(5, CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingRestocked);
    });

    it('ListingRestocked carries the updated total quantity', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION);
      listing.pullDomainEvents();
      listing.restock(7, CORRELATION);
      const event = listing.pullDomainEvents()[0] as ListingRestocked;
      expect(event.newQuantity).toBe(7);
    });

    it('throws InvalidListingTransitionException when DRAFT', () => {
      const listing = Listing.create(makeProps());
      expect(() => listing.restock(1, CORRELATION)).toThrow(InvalidListingTransitionException);
    });

    it('throws InvalidListingTransitionException when SUSPENDED', () => {
      const listing = makeActiveListing();
      listing.suspend('risk', CORRELATION);
      expect(() => listing.restock(1, CORRELATION)).toThrow(InvalidListingTransitionException);
    });

    it('throws InvalidListingTransitionException when CLOSED', () => {
      const listing = makeActiveListing();
      listing.close('done', CORRELATION);
      expect(() => listing.restock(1, CORRELATION)).toThrow(InvalidListingTransitionException);
    });

    it('throws DomainInvariantException for amount of 0', () => {
      const listing = makeActiveListing();
      expect(() => listing.restock(0, CORRELATION)).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a negative amount', () => {
      const listing = makeActiveListing();
      expect(() => listing.restock(-5, CORRELATION)).toThrow(DomainInvariantException);
    });
  });

  // ─── suspend() ──────────────────────────────────────────────────────────────

  describe('suspend()', () => {
    it('transitions ACTIVE → SUSPENDED', () => {
      const listing = makeActiveListing();
      listing.suspend('risk review', CORRELATION);
      expect(listing.status).toBe(ListingStatus.SUSPENDED);
    });

    it('raises a ListingSuspended event', () => {
      const listing = makeActiveListing();
      listing.suspend('risk review', CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingSuspended);
    });

    it('ListingSuspended carries the reason', () => {
      const listing = makeActiveListing();
      listing.suspend('fraud detected', CORRELATION);
      const event = listing.pullDomainEvents()[0] as ListingSuspended;
      expect(event.reason).toBe('fraud detected');
    });

    it('throws InvalidListingTransitionException when already SUSPENDED', () => {
      const listing = makeActiveListing();
      listing.suspend('first', CORRELATION);
      expect(() => listing.suspend('second', CORRELATION)).toThrow(
        InvalidListingTransitionException,
      );
    });

    it('throws InvalidListingTransitionException when DRAFT', () => {
      const listing = Listing.create(makeProps());
      expect(() => listing.suspend('risk', CORRELATION)).toThrow(
        InvalidListingTransitionException,
      );
    });

    it('throws DomainInvariantException if reason is empty', () => {
      const listing = makeActiveListing();
      expect(() => listing.suspend('', CORRELATION)).toThrow(DomainInvariantException);
    });
  });

  // ─── restore() ──────────────────────────────────────────────────────────────

  describe('restore()', () => {
    it('transitions SUSPENDED → ACTIVE', () => {
      const listing = makeActiveListing();
      listing.suspend('risk', CORRELATION);
      listing.pullDomainEvents();
      listing.restore(CORRELATION);
      expect(listing.status).toBe(ListingStatus.ACTIVE);
    });

    it('raises a ListingRestored event', () => {
      const listing = makeActiveListing();
      listing.suspend('risk', CORRELATION);
      listing.pullDomainEvents();
      listing.restore(CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingRestored);
    });

    it('throws InvalidListingTransitionException when not SUSPENDED', () => {
      const listing = makeActiveListing();
      expect(() => listing.restore(CORRELATION)).toThrow(InvalidListingTransitionException);
    });
  });

  // ─── close() ────────────────────────────────────────────────────────────────

  describe('close()', () => {
    it('transitions DRAFT → CLOSED', () => {
      const listing = Listing.create(makeProps());
      listing.close('discard', CORRELATION);
      expect(listing.status).toBe(ListingStatus.CLOSED);
    });

    it('transitions ACTIVE → CLOSED', () => {
      const listing = makeActiveListing();
      listing.close('sold elsewhere', CORRELATION);
      expect(listing.status).toBe(ListingStatus.CLOSED);
    });

    it('transitions SOLD_OUT → CLOSED', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION);
      listing.pullDomainEvents();
      listing.close('closing down', CORRELATION);
      expect(listing.status).toBe(ListingStatus.CLOSED);
    });

    it('transitions SUSPENDED → CLOSED', () => {
      const listing = makeActiveListing();
      listing.suspend('risk', CORRELATION);
      listing.pullDomainEvents();
      listing.close('admin close', CORRELATION);
      expect(listing.status).toBe(ListingStatus.CLOSED);
    });

    it('raises a ListingClosed event', () => {
      const listing = makeActiveListing();
      listing.close('done', CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingClosed);
    });

    it('ListingClosed carries closedFromStatus', () => {
      const listing = makeActiveListing();
      listing.close('sold elsewhere', CORRELATION);
      const event = listing.pullDomainEvents()[0] as ListingClosed;
      expect(event.closedFromStatus).toBe(ListingStatus.ACTIVE);
      expect(event.reason).toBe('sold elsewhere');
    });

    it('isTerminal is true after close()', () => {
      const listing = makeActiveListing();
      listing.close('done', CORRELATION);
      expect(listing.isTerminal).toBe(true);
    });

    it('throws InvalidListingTransitionException if already CLOSED', () => {
      const listing = makeActiveListing();
      listing.close('first', CORRELATION);
      expect(() => listing.close('second', CORRELATION)).toThrow(
        InvalidListingTransitionException,
      );
    });

    it('throws DomainInvariantException if reason is empty', () => {
      const listing = makeActiveListing();
      expect(() => listing.close('', CORRELATION)).toThrow(DomainInvariantException);
    });
  });

  // ─── updatePrice() ──────────────────────────────────────────────────────────

  describe('updatePrice()', () => {
    it('updates price on a DRAFT listing', () => {
      const listing = Listing.create(makeProps({ price: 50_000 }));
      listing.pullDomainEvents();
      listing.updatePrice(40_000, CORRELATION);
      expect(listing.price).toBe(40_000);
    });

    it('updates price on an ACTIVE listing', () => {
      const listing = makeActiveListing({ price: 50_000 });
      listing.updatePrice(45_000, CORRELATION);
      expect(listing.price).toBe(45_000);
    });

    it('raises a ListingPriceUpdated event', () => {
      const listing = makeActiveListing({ price: 50_000 });
      listing.updatePrice(45_000, CORRELATION);
      const events = listing.pullDomainEvents();
      expect(events).toHaveLength(1);
      expect(events[0]).toBeInstanceOf(ListingPriceUpdated);
    });

    it('ListingPriceUpdated carries old and new prices', () => {
      const listing = makeActiveListing({ price: 50_000 });
      listing.updatePrice(45_000, CORRELATION);
      const event = listing.pullDomainEvents()[0] as ListingPriceUpdated;
      expect(event.oldPrice).toBe(50_000);
      expect(event.newPrice).toBe(45_000);
      expect(event.currency).toBe('KRW');
    });

    it('throws ListingNotEditableException on a SOLD_OUT listing', () => {
      const listing = makeActiveListing({ quantity: 1 });
      listing.decreaseQuantity(1, CORRELATION);
      expect(() => listing.updatePrice(40_000, CORRELATION)).toThrow(
        ListingNotEditableException,
      );
    });

    it('throws ListingNotEditableException on a SUSPENDED listing', () => {
      const listing = makeActiveListing();
      listing.suspend('risk', CORRELATION);
      expect(() => listing.updatePrice(40_000, CORRELATION)).toThrow(
        ListingNotEditableException,
      );
    });

    it('throws ListingNotEditableException on a CLOSED listing', () => {
      const listing = makeActiveListing();
      listing.close('done', CORRELATION);
      expect(() => listing.updatePrice(40_000, CORRELATION)).toThrow(
        ListingNotEditableException,
      );
    });

    it('throws DomainInvariantException for price of 0', () => {
      const listing = makeActiveListing();
      expect(() => listing.updatePrice(0, CORRELATION)).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a negative price', () => {
      const listing = makeActiveListing();
      expect(() => listing.updatePrice(-100, CORRELATION)).toThrow(DomainInvariantException);
    });

    it('throws DomainInvariantException for a float price', () => {
      const listing = makeActiveListing();
      expect(() => listing.updatePrice(49_999.5, CORRELATION)).toThrow(DomainInvariantException);
    });
  });

  // ─── toSnapshot() ───────────────────────────────────────────────────────────

  describe('toSnapshot()', () => {
    it('returns a plain object with all persisted fields', () => {
      const listing  = Listing.create(makeProps());
      const snapshot = listing.toSnapshot();

      expect(snapshot.id).toBe(listing.id.value);
      expect(snapshot.sellerId).toBe('usr_seller');
      expect(snapshot.gameCode).toBe('BNS');
      expect(snapshot.productType).toBe(ProductType.GAME_ITEM);
      expect(snapshot.title).toBe('Moonwater Soul Shield x10');
      expect(snapshot.price).toBe(50_000);
      expect(snapshot.currency).toBe('KRW');
      expect(snapshot.quantity).toBe(5);
      expect(snapshot.status).toBe(ListingStatus.DRAFT);
      expect(snapshot.version).toBe(0);
      expect(snapshot.createdAt).toBeInstanceOf(Date);
      expect(snapshot.updatedAt).toBeInstanceOf(Date);
    });

    it('snapshot dates are defensive copies (not the same reference)', () => {
      const listing  = Listing.create(makeProps());
      const snap1    = listing.toSnapshot();
      const snap2    = listing.toSnapshot();
      expect(snap1.createdAt).not.toBe(snap2.createdAt);
    });

    it('round-trips cleanly through reconstitute()', () => {
      const original  = makeActiveListing({ price: 30_000 });
      original.suspend('audit', CORRELATION);
      const snapshot  = original.toSnapshot();
      const restored  = Listing.reconstitute(snapshot);

      expect(restored.id.value).toBe(original.id.value);
      expect(restored.status).toBe(ListingStatus.SUSPENDED);
      expect(restored.price).toBe(30_000);
      expect(restored.quantity).toBe(original.quantity);
    });
  });

  // ─── Domain invariants ───────────────────────────────────────────────────────

  describe('domain invariants', () => {
    it('does not know about Trade, Wallet, or Payment types', () => {
      // Structural test: no property on the aggregate references those domains
      const listing = makeActiveListing();
      const keys    = Object.getOwnPropertyNames(listing);
      const forbidden = ['tradeId', 'walletId', 'paymentId', 'reservationId'];
      forbidden.forEach((key) => expect(keys).not.toContain(key));
    });

    it('quantity never goes below 0', () => {
      const listing = makeActiveListing({ quantity: 3 });
      listing.decreaseQuantity(3, CORRELATION); // → SOLD_OUT
      expect(listing.quantity).toBe(0);
      expect(listing.quantity).toBeGreaterThanOrEqual(0);
    });

    it('isTerminal is false for non-CLOSED statuses', () => {
      expect(Listing.create(makeProps()).isTerminal).toBe(false);
      expect(makeActiveListing().isTerminal).toBe(false);
    });
  });

  // ─── Product attributes ───────────────────────────────────────────────────

  describe('product attributes', () => {
    describe('create() with attributes', () => {
      it('accepts optional attributes on creation', () => {
        const listing = Listing.create(makeProps({
          attributes: [
            ProductAttribute.number('level', 80),
            ProductAttribute.string('server', 'Bera'),
          ],
        }));
        expect(listing.attributes.size).toBe(2);
        expect(listing.attributes.get('level')!.numberValue).toBe(80);
      });

      it('defaults to empty collection when no attributes provided', () => {
        const listing = Listing.create(makeProps());
        expect(listing.attributes.isEmpty).toBe(true);
      });
    });

    describe('setAttributes()', () => {
      it('replaces the entire attribute collection on a DRAFT listing', () => {
        const listing = Listing.create(makeProps());
        listing.pullDomainEvents();

        const collection = ProductAttributeCollection.from([
          ProductAttribute.number('level', 80),
          ProductAttribute.string('server', 'Bera'),
        ]);
        listing.setAttributes(collection, CORRELATION);

        expect(listing.attributes.size).toBe(2);
      });

      it('replaces on an ACTIVE listing', () => {
        const listing = makeActiveListing();
        const collection = ProductAttributeCollection.from([
          ProductAttribute.number('level', 80),
        ]);
        listing.setAttributes(collection, CORRELATION);

        expect(listing.attributes.size).toBe(1);
      });

      it('raises a ListingAttributesSet event', () => {
        const listing = makeActiveListing();
        const collection = ProductAttributeCollection.from([
          ProductAttribute.number('level', 80),
        ]);
        listing.setAttributes(collection, CORRELATION);

        const events = listing.pullDomainEvents();
        expect(events).toHaveLength(1);
        expect(events[0]).toBeInstanceOf(ListingAttributesSet);
        const event = events[0] as ListingAttributesSet;
        expect(event.attributes).toHaveLength(1);
        expect(event.attributes[0].key).toBe('level');
      });

      it('throws ListingNotEditableException on SOLD_OUT', () => {
        const listing = makeActiveListing({ quantity: 1 });
        listing.decreaseQuantity(1, CORRELATION);
        listing.pullDomainEvents();

        expect(() =>
          listing.setAttributes(ProductAttributeCollection.empty(), CORRELATION),
        ).toThrow(ListingNotEditableException);
      });

      it('throws ListingNotEditableException on CLOSED', () => {
        const listing = makeActiveListing();
        listing.close('done', CORRELATION);
        listing.pullDomainEvents();

        expect(() =>
          listing.setAttributes(ProductAttributeCollection.empty(), CORRELATION),
        ).toThrow(ListingNotEditableException);
      });
    });

    describe('setAttribute()', () => {
      it('adds a new attribute', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);

        expect(listing.attributes.has('level')).toBe(true);
      });

      it('replaces an existing attribute', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.setAttribute(ProductAttribute.number('level', 90), CORRELATION);

        expect(listing.attributes.get('level')!.numberValue).toBe(90);
      });

      it('raises ListingAttributeUpdated with null oldValue for new attribute', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);

        const events = listing.pullDomainEvents();
        expect(events).toHaveLength(1);
        const event = events[0] as ListingAttributeUpdated;
        expect(event.key).toBe('level');
        expect(event.oldValue).toBeNull();
        expect(event.newValue.value).toBe(80);
      });

      it('raises ListingAttributeUpdated with snapshot oldValue for replacement', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.pullDomainEvents();

        listing.setAttribute(ProductAttribute.number('level', 90), CORRELATION);
        const events = listing.pullDomainEvents();
        const event = events[0] as ListingAttributeUpdated;
        expect(event.oldValue!.value).toBe(80);
        expect(event.newValue.value).toBe(90);
      });

      it('throws ListingNotEditableException on non-editable status', () => {
        const listing = makeActiveListing();
        listing.suspend('risk', CORRELATION);
        listing.pullDomainEvents();

        expect(() =>
          listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION),
        ).toThrow(ListingNotEditableException);
      });
    });

    describe('removeAttribute()', () => {
      it('removes an existing attribute', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.pullDomainEvents();

        listing.removeAttribute('level', CORRELATION);
        expect(listing.attributes.has('level')).toBe(false);
      });

      it('raises ListingAttributeRemoved event', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.pullDomainEvents();

        listing.removeAttribute('level', CORRELATION);
        const events = listing.pullDomainEvents();
        expect(events).toHaveLength(1);
        expect(events[0]).toBeInstanceOf(ListingAttributeRemoved);
        const event = events[0] as ListingAttributeRemoved;
        expect(event.key).toBe('level');
        expect(event.removedValue.value).toBe(80);
      });

      it('throws AttributeNotFoundException for missing key', () => {
        const listing = makeActiveListing();
        expect(() => listing.removeAttribute('missing', CORRELATION)).toThrow(
          AttributeNotFoundException,
        );
      });

      it('throws ListingNotEditableException on CLOSED', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.close('done', CORRELATION);
        listing.pullDomainEvents();

        expect(() => listing.removeAttribute('level', CORRELATION)).toThrow(
          ListingNotEditableException,
        );
      });
    });

    describe('toSnapshot() with attributes', () => {
      it('includes attributes in the snapshot', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.setAttribute(ProductAttribute.string('server', 'Bera'), CORRELATION);

        const snap = listing.toSnapshot();
        expect(snap.attributes).toHaveLength(2);
        expect(snap.attributes!.map((a) => a.key).sort()).toEqual(['level', 'server']);
      });

      it('round-trips through reconstitute', () => {
        const listing = makeActiveListing();
        listing.setAttribute(ProductAttribute.number('level', 80), CORRELATION);
        listing.setAttribute(ProductAttribute.string('server', 'Bera'), CORRELATION);

        const restored = Listing.reconstitute(listing.toSnapshot());
        expect(restored.attributes.size).toBe(2);
        expect(restored.attributes.get('level')!.numberValue).toBe(80);
        expect(restored.attributes.get('server')!.stringValue).toBe('Bera');
      });

      it('handles reconstitute from snapshot without attributes (backward compat)', () => {
        // Simulate a legacy snapshot that does not include the attributes field.
        const snap: ListingSnapshot = {
          id:          'f47ac10b-58cc-4372-a567-0e02b2c3d479',
          sellerId:    'usr_seller',
          gameCode:    'BNS',
          productType: ProductType.GAME_ITEM,
          title:       'Test',
          price:       50_000,
          currency:    'KRW',
          quantity:    5,
          status:      ListingStatus.ACTIVE,
          version:     1,
          createdAt:   new Date(),
          updatedAt:   new Date(),
        };
        const listing = Listing.reconstitute(snap);
        expect(listing.attributes.isEmpty).toBe(true);
      });
    });
  });
});
