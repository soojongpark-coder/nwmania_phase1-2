import { InMemoryNotificationLogRepository } from './InMemoryNotificationLogRepository';
import { NotificationMessage }               from '../../domain/model/NotificationMessage';
import { NotificationChannel }               from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }                from '../../domain/enums/NotificationStatus.enum';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeMessage(overrides: Partial<NotificationMessage> = {}): NotificationMessage {
  return {
    messageId:     `msg-${Math.random().toString(36).slice(2)}`,
    channel:       NotificationChannel.SMS,
    recipient:     '+821012345678',
    triggeredBy:   'TRADE_COMPLETED',
    correlationId: 'corr-001',
    createdAt:     new Date(),
    body:          'Your trade is complete.',
    status:        NotificationStatus.SENT,
    sentAt:        new Date(),
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('InMemoryNotificationLogRepository', () => {
  let repo: InMemoryNotificationLogRepository;

  beforeEach(() => {
    repo = new InMemoryNotificationLogRepository();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Initial state
  // ═══════════════════════════════════════════════════════════════════════════

  describe('initial state', () => {
    it('starts empty', () => {
      expect(repo.size).toBe(0);
    });

    it('findById returns undefined when not found', async () => {
      expect(await repo.findById('no-such-id')).toBeUndefined();
    });

    it('findByCorrelationId returns empty array when no entries', async () => {
      expect(await repo.findByCorrelationId('corr-001')).toEqual([]);
    });

    it('findByRecipient returns empty array when no entries', async () => {
      expect(await repo.findByRecipient('+821012345678')).toEqual([]);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // save
  // ═══════════════════════════════════════════════════════════════════════════

  describe('save', () => {
    it('increments size after each save', async () => {
      await repo.save(makeMessage({ messageId: 'm-1' }));
      expect(repo.size).toBe(1);

      await repo.save(makeMessage({ messageId: 'm-2' }));
      expect(repo.size).toBe(2);
    });

    it('persists the message so findById can retrieve it', async () => {
      const msg = makeMessage({ messageId: 'abc-123' });
      await repo.save(msg);

      const found = await repo.findById('abc-123');
      expect(found).toBeDefined();
      expect(found!.messageId).toBe('abc-123');
    });

    it('saves all fields faithfully', async () => {
      const msg = makeMessage({
        messageId:        'full-msg',
        channel:          NotificationChannel.BIZTALK,
        recipient:        '+821099998888',
        triggeredBy:      'PAYMENT_SUCCEEDED',
        correlationId:    'corr-xyz',
        templateId:       'payment-complete',
        templateParams:   { amount: '50000' },
        body:             'fallback sms body',
        status:           NotificationStatus.FAILED,
        failureReason:    'template not approved',
        providerMessageId: undefined,
      });

      await repo.save(msg);

      const found = await repo.findById('full-msg');
      expect(found).toEqual(msg);
    });

    it('saves a FAILED message without sentAt or providerMessageId', async () => {
      const msg = makeMessage({
        messageId:     'failed-msg',
        status:        NotificationStatus.FAILED,
        failureReason: 'provider error',
        sentAt:        undefined,
      });

      await expect(repo.save(msg)).resolves.not.toThrow();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // findById
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findById', () => {
    it('returns the correct message by messageId', async () => {
      await repo.save(makeMessage({ messageId: 'find-me',  recipient: '+82101111111' }));
      await repo.save(makeMessage({ messageId: 'not-me',   recipient: '+82102222222' }));

      const found = await repo.findById('find-me');
      expect(found!.recipient).toBe('+82101111111');
    });

    it('returns undefined for an unknown messageId', async () => {
      await repo.save(makeMessage());
      expect(await repo.findById('unknown')).toBeUndefined();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // findByCorrelationId
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findByCorrelationId', () => {
    it('returns all messages for a given correlationId', async () => {
      await repo.save(makeMessage({ messageId: 'm1', correlationId: 'corr-A' }));
      await repo.save(makeMessage({ messageId: 'm2', correlationId: 'corr-A' }));
      await repo.save(makeMessage({ messageId: 'm3', correlationId: 'corr-B' }));

      const results = await repo.findByCorrelationId('corr-A');
      expect(results).toHaveLength(2);
      expect(results.map((r) => r.messageId)).toEqual(['m1', 'm2']);
    });

    it('returns empty array when correlationId has no messages', async () => {
      await repo.save(makeMessage({ correlationId: 'corr-A' }));
      expect(await repo.findByCorrelationId('corr-B')).toEqual([]);
    });

    it('preserves insertion order', async () => {
      for (let i = 1; i <= 4; i++) {
        await repo.save(makeMessage({ messageId: `m${i}`, correlationId: 'corr-order' }));
      }
      const results = await repo.findByCorrelationId('corr-order');
      expect(results.map((r) => r.messageId)).toEqual(['m1', 'm2', 'm3', 'm4']);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // findByRecipient
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findByRecipient', () => {
    it('returns all messages sent to a given recipient', async () => {
      await repo.save(makeMessage({ messageId: 'm1', recipient: '+82101111111' }));
      await repo.save(makeMessage({ messageId: 'm2', recipient: '+82101111111' }));
      await repo.save(makeMessage({ messageId: 'm3', recipient: '+82102222222' }));

      const results = await repo.findByRecipient('+82101111111');
      expect(results).toHaveLength(2);
      expect(results.map((r) => r.messageId)).toEqual(['m1', 'm2']);
    });

    it('returns empty array when recipient has no messages', async () => {
      await repo.save(makeMessage({ recipient: '+82101111111' }));
      expect(await repo.findByRecipient('+82109999999')).toEqual([]);
    });

    it('preserves insertion order for same recipient', async () => {
      for (let i = 1; i <= 3; i++) {
        await repo.save(makeMessage({ messageId: `m${i}`, recipient: '+82100000000' }));
      }
      const results = await repo.findByRecipient('+82100000000');
      expect(results.map((r) => r.messageId)).toEqual(['m1', 'm2', 'm3']);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // all (test helper)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('all (test helper)', () => {
    it('returns all messages in insertion order', async () => {
      await repo.save(makeMessage({ messageId: 'a' }));
      await repo.save(makeMessage({ messageId: 'b' }));
      await repo.save(makeMessage({ messageId: 'c' }));

      expect(repo.all.map((m) => m.messageId)).toEqual(['a', 'b', 'c']);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Instance isolation
  // ═══════════════════════════════════════════════════════════════════════════

  describe('instance isolation', () => {
    it('two instances do not share state', async () => {
      const repo2 = new InMemoryNotificationLogRepository();
      await repo.save(makeMessage({ messageId: 'only-in-repo1' }));

      expect(repo.size).toBe(1);
      expect(repo2.size).toBe(0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Cross-index consistency
  // ═══════════════════════════════════════════════════════════════════════════

  describe('cross-index consistency', () => {
    it('a saved message is findable by messageId, correlationId, and recipient', async () => {
      const msg = makeMessage({
        messageId:     'cross-123',
        correlationId: 'corr-cross',
        recipient:     '+82101234567',
      });
      await repo.save(msg);

      const byId   = await repo.findById('cross-123');
      const byCorr = await repo.findByCorrelationId('corr-cross');
      const byRecip = await repo.findByRecipient('+82101234567');

      expect(byId!.messageId).toBe('cross-123');
      expect(byCorr.map((m) => m.messageId)).toContain('cross-123');
      expect(byRecip.map((m) => m.messageId)).toContain('cross-123');
    });
  });
});
