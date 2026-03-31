import { StubBiztalkSender }   from './StubBiztalkSender';
import { NotificationChannel } from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }  from '../../domain/enums/NotificationStatus.enum';
import { NotificationMessage } from '../../domain/model/NotificationMessage';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeMessage(overrides: Partial<NotificationMessage> = {}): NotificationMessage {
  return {
    messageId:      'msg-001',
    channel:        NotificationChannel.BIZTALK,
    recipient:      '+821012345678',
    triggeredBy:    'TRADE_COMPLETED',
    correlationId:  'corr-001',
    createdAt:      new Date(),
    templateId:     'trade-complete-buyer',
    templateParams: { tradeId: 'TRD-001', sellerName: '판매자A' },
    body:           '거래가 완료되었습니다.',  // SMS fallback
    status:         NotificationStatus.SENT,
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('StubBiztalkSender', () => {
  let sender: StubBiztalkSender;

  beforeEach(() => {
    sender = new StubBiztalkSender();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Channel discriminant
  // ═══════════════════════════════════════════════════════════════════════════

  describe('channel', () => {
    it('has channel === NotificationChannel.BIZTALK', () => {
      expect(sender.channel).toBe(NotificationChannel.BIZTALK);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — always SENT
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send()', () => {
    it('returns status SENT', async () => {
      const result = await sender.send(makeMessage());
      expect(result.status).toBe('SENT');
    });

    it('returns a sentAt Date', async () => {
      const before = new Date();
      const result = await sender.send(makeMessage());
      const after  = new Date();

      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.sentAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
        expect(result.sentAt.getTime()).toBeLessThanOrEqual(after.getTime());
      }
    });

    it('returns a providerMessageId containing the messageId', async () => {
      const result = await sender.send(makeMessage({ messageId: 'test-msg-id' }));
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toContain('test-msg-id');
      }
    });

    it('providerMessageId follows the stub-biztalk-<messageId> format', async () => {
      const result = await sender.send(makeMessage({ messageId: 'biz-456' }));
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('stub-biztalk-biz-456');
      }
    });

    it('does not throw for a message without templateId or templateParams', async () => {
      await expect(
        sender.send(makeMessage({ templateId: undefined, templateParams: undefined })),
      ).resolves.toBeDefined();
    });

    it('does not throw for a message without a fallback body', async () => {
      await expect(
        sender.send(makeMessage({ body: undefined })),
      ).resolves.toBeDefined();
    });

    it('each call returns a fresh sentAt', async () => {
      const r1 = await sender.send(makeMessage({ messageId: 'm1' }));
      await new Promise((resolve) => setTimeout(resolve, 5));
      const r2 = await sender.send(makeMessage({ messageId: 'm2' }));

      expect(r1.status).toBe('SENT');
      expect(r2.status).toBe('SENT');
      if (r1.status === 'SENT' && r2.status === 'SENT') {
        expect(r2.sentAt.getTime()).toBeGreaterThanOrEqual(r1.sentAt.getTime());
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Never throws
  // ═══════════════════════════════════════════════════════════════════════════

  describe('never throws', () => {
    it('resolves for a standard Biztalk message', async () => {
      await expect(sender.send(makeMessage())).resolves.toBeDefined();
    });

    it('resolves for an SMS-shaped message passed to the Biztalk sender', async () => {
      // Stubs are lenient — they do not validate channel consistency
      await expect(
        sender.send(
          makeMessage({
            channel:        NotificationChannel.SMS,
            templateId:     undefined,
            templateParams: undefined,
            body:           'plain sms text',
          }),
        ),
      ).resolves.toBeDefined();
    });
  });
});
