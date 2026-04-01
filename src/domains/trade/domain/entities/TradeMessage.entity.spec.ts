import { TradeMessage, CreateTradeMessageProps } from './TradeMessage.entity';
import { MessageAuthorType }  from '../enums/MessageAuthorType.enum';
import { DomainInvariantException } from '../../../../shared/domain/exceptions/DomainException';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function makeProps(overrides: Partial<CreateTradeMessageProps> = {}): CreateTradeMessageProps {
  return {
    tradeId:    'trade-001',
    authorId:   'usr_buyer',
    authorType: MessageAuthorType.BUYER,
    content:    'Hello, is this item still available?',
    ...overrides,
  };
}

describe('TradeMessage entity', () => {
  describe('create()', () => {
    it('creates a message with a UUID id', () => {
      const msg = TradeMessage.create(makeProps());
      expect(msg.id).toMatch(UUID_V4);
    });

    it('stores tradeId, authorId, authorType, and content', () => {
      const msg = TradeMessage.create(makeProps());
      expect(msg.tradeId).toBe('trade-001');
      expect(msg.authorId).toBe('usr_buyer');
      expect(msg.authorType).toBe(MessageAuthorType.BUYER);
      expect(msg.content).toBe('Hello, is this item still available?');
    });

    it('defaults isDisputeEvidence to false', () => {
      const msg = TradeMessage.create(makeProps());
      expect(msg.isDisputeEvidence).toBe(false);
    });

    it('accepts isDisputeEvidence = true', () => {
      const msg = TradeMessage.create(makeProps({ isDisputeEvidence: true }));
      expect(msg.isDisputeEvidence).toBe(true);
    });

    it('defaults metadata to null', () => {
      const msg = TradeMessage.create(makeProps());
      expect(msg.metadata).toBeNull();
    });

    it('accepts metadata', () => {
      const msg = TradeMessage.create(makeProps({
        metadata: { attachmentUrl: 'https://example.com/screenshot.png' },
      }));
      expect(msg.metadata).toEqual({ attachmentUrl: 'https://example.com/screenshot.png' });
    });

    it('trims content', () => {
      const msg = TradeMessage.create(makeProps({ content: '  Hello  ' }));
      expect(msg.content).toBe('Hello');
    });

    it('throws on empty tradeId', () => {
      expect(() => TradeMessage.create(makeProps({ tradeId: '' }))).toThrow(DomainInvariantException);
    });

    it('throws on empty authorId', () => {
      expect(() => TradeMessage.create(makeProps({ authorId: '' }))).toThrow(DomainInvariantException);
    });

    it('throws on empty content', () => {
      expect(() => TradeMessage.create(makeProps({ content: '' }))).toThrow(DomainInvariantException);
    });

    it('throws on content exceeding 5000 characters', () => {
      expect(() => TradeMessage.create(makeProps({ content: 'x'.repeat(5001) }))).toThrow(
        DomainInvariantException,
      );
    });

    it('accepts content at exactly 5000 characters', () => {
      const msg = TradeMessage.create(makeProps({ content: 'x'.repeat(5000) }));
      expect(msg.content).toHaveLength(5000);
    });

    it('generates unique IDs', () => {
      const a = TradeMessage.create(makeProps());
      const b = TradeMessage.create(makeProps());
      expect(a.id).not.toBe(b.id);
    });

    it('supports all author types', () => {
      for (const type of Object.values(MessageAuthorType)) {
        const msg = TradeMessage.create(makeProps({ authorType: type }));
        expect(msg.authorType).toBe(type);
      }
    });
  });

  describe('reconstitute()', () => {
    it('restores all fields from snapshot', () => {
      const original = TradeMessage.create(makeProps({ isDisputeEvidence: true }));
      const restored = TradeMessage.reconstitute(original.toSnapshot());
      expect(restored.id).toBe(original.id);
      expect(restored.tradeId).toBe(original.tradeId);
      expect(restored.content).toBe(original.content);
      expect(restored.isDisputeEvidence).toBe(true);
    });
  });

  describe('toSnapshot()', () => {
    it('produces a complete snapshot', () => {
      const msg  = TradeMessage.create(makeProps());
      const snap = msg.toSnapshot();
      expect(snap.id).toBe(msg.id);
      expect(snap.tradeId).toBe('trade-001');
      expect(snap.authorType).toBe(MessageAuthorType.BUYER);
      expect(snap.isDisputeEvidence).toBe(false);
    });

    it('returns defensive date copy', () => {
      const msg  = TradeMessage.create(makeProps());
      const snap = msg.toSnapshot();
      snap.createdAt.setFullYear(1900);
      expect(msg.createdAt.getFullYear()).not.toBe(1900);
    });
  });
});
