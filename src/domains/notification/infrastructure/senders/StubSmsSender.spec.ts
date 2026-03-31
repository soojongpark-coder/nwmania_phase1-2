import { StubSmsSender }       from './StubSmsSender';
import { NotificationChannel } from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }  from '../../domain/enums/NotificationStatus.enum';
import { NotificationMessage } from '../../domain/model/NotificationMessage';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeMessage(overrides: Partial<NotificationMessage> = {}): NotificationMessage {
  return {
    messageId:     'msg-001',
    channel:       NotificationChannel.SMS,
    recipient:     '+821012345678',
    triggeredBy:   'TRADE_COMPLETED',
    correlationId: 'corr-001',
    createdAt:     new Date(),
    body:          'Your trade has been completed.',
    status:        NotificationStatus.SENT,
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('StubSmsSender', () => {
  let sender: StubSmsSender;

  beforeEach(() => {
    sender = new StubSmsSender();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Channel discriminant
  // ═══════════════════════════════════════════════════════════════════════════

  describe('channel', () => {
    it('has channel === NotificationChannel.SMS', () => {
      expect(sender.channel).toBe(NotificationChannel.SMS);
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

    it('providerMessageId follows the stub-sms-<messageId> format', async () => {
      const result = await sender.send(makeMessage({ messageId: 'abc-123' }));
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('stub-sms-abc-123');
      }
    });

    it('does not throw for a message without a body', async () => {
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
    it('resolves for a minimal message', async () => {
      await expect(sender.send(makeMessage())).resolves.toBeDefined();
    });

    it('resolves for a Biztalk-shaped message passed to the SMS sender', async () => {
      // Stubs are lenient — they do not validate channel consistency
      await expect(
        sender.send(
          makeMessage({
            channel:        NotificationChannel.BIZTALK,
            templateId:     'tmpl-001',
            templateParams: { key: 'value' },
            body:           undefined,
          }),
        ),
      ).resolves.toBeDefined();
    });
  });
});
