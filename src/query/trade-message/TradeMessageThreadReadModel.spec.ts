import { toTradeMessageThread }  from './TradeMessageThreadReadModel';
import { TradeMessage }         from '../../domains/trade/domain/entities/TradeMessage.entity';
import { MessageAuthorType }    from '../../domains/trade/domain/enums/MessageAuthorType.enum';

function makeMessage(overrides: {
  authorId?: string;
  authorType?: MessageAuthorType;
  content?: string;
  isDisputeEvidence?: boolean;
} = {}): TradeMessage {
  return TradeMessage.create({
    tradeId:           'trade-001',
    authorId:          overrides.authorId ?? 'usr_buyer',
    authorType:        overrides.authorType ?? MessageAuthorType.BUYER,
    content:           overrides.content ?? 'Test message',
    isDisputeEvidence: overrides.isDisputeEvidence ?? false,
  });
}

describe('TradeMessageThreadReadModel', () => {
  describe('toTradeMessageThread()', () => {
    it('projects messages into a thread', () => {
      const messages = [
        makeMessage({ content: 'First' }),
        makeMessage({ content: 'Second', authorType: MessageAuthorType.SELLER, authorId: 'usr_seller' }),
      ];
      const thread = toTradeMessageThread('trade-001', messages);

      expect(thread.tradeId).toBe('trade-001');
      expect(thread.totalCount).toBe(2);
      expect(thread.messages).toHaveLength(2);
      expect(thread.messages[0].content).toBe('First');
      expect(thread.messages[1].content).toBe('Second');
    });

    it('counts evidence messages', () => {
      const messages = [
        makeMessage({ content: 'Normal' }),
        makeMessage({ content: 'Evidence 1', isDisputeEvidence: true }),
        makeMessage({ content: 'Evidence 2', isDisputeEvidence: true }),
      ];
      const thread = toTradeMessageThread('trade-001', messages);

      expect(thread.evidenceCount).toBe(2);
    });

    it('returns empty thread for no messages', () => {
      const thread = toTradeMessageThread('trade-001', []);
      expect(thread.totalCount).toBe(0);
      expect(thread.messages).toEqual([]);
      expect(thread.evidenceCount).toBe(0);
    });

    it('formats timestamps as ISO 8601', () => {
      const thread = toTradeMessageThread('trade-001', [makeMessage()]);
      expect(thread.messages[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('includes all message fields', () => {
      const msg = makeMessage({
        content:           'Evidence msg',
        isDisputeEvidence: true,
        authorType:        MessageAuthorType.ADMIN,
        authorId:          'admin_1',
      });
      const thread = toTradeMessageThread('trade-001', [msg]);
      const entry  = thread.messages[0];

      expect(entry.messageId).toBeTruthy();
      expect(entry.authorId).toBe('admin_1');
      expect(entry.authorType).toBe(MessageAuthorType.ADMIN);
      expect(entry.isDisputeEvidence).toBe(true);
    });

    it('does not leak domain entity instances', () => {
      const thread = toTradeMessageThread('trade-001', [makeMessage()]);
      const json   = JSON.stringify(thread);
      const parsed = JSON.parse(json);
      expect(parsed.tradeId).toBe('trade-001');
      expect(parsed.messages[0].messageId).toBeTruthy();
    });
  });
});
