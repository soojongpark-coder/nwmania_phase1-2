import { jest } from '@jest/globals';
import { DevSmsSender, DevSmsSentRecord } from './DevSmsSender';
import { NotificationChannel }            from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }             from '../../domain/enums/NotificationStatus.enum';
import { NotificationMessage }            from '../../domain/model/NotificationMessage';
import { ILogger }                        from '../../../../infrastructure/logging/Logger';

// ─── Logger spy factory ───────────────────────────────────────────────────────

interface LogCall {
  msg:     string;
  context: Record<string, unknown>;
}

function makeSpyLogger(): { logger: ILogger; infoCalls: LogCall[] } {
  const infoCalls: LogCall[] = [];

  const logger: ILogger = {
    trace: jest.fn(),
    debug: jest.fn(),
    info:  (msg, context = {}) => { infoCalls.push({ msg, context }); },
    warn:  jest.fn(),
    error: jest.fn(),
    fatal: jest.fn(),
    child: (_bindings) => logger, // child returns the same spy for simplicity
  };

  return { logger, infoCalls };
}

// ─── Message factory ──────────────────────────────────────────────────────────

function makeMessage(overrides: Partial<NotificationMessage> = {}): NotificationMessage {
  return {
    messageId:     'msg-001',
    channel:       NotificationChannel.SMS,
    recipient:     '+821012345678',
    triggeredBy:   'TRADE_COMPLETED',
    correlationId: 'corr-001',
    createdAt:     new Date('2025-01-15T10:00:00Z'),
    body:          'Your trade has been completed.',
    status:        NotificationStatus.SENT,
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('DevSmsSender', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // Channel discriminant
  // ═══════════════════════════════════════════════════════════════════════════

  describe('channel', () => {
    it('has channel === NotificationChannel.SMS', () => {
      const { logger } = makeSpyLogger();
      expect(new DevSmsSender(logger).channel).toBe(NotificationChannel.SMS);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — result shape
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send() — result shape', () => {
    it('returns status SENT', async () => {
      const { logger } = makeSpyLogger();
      const result = await new DevSmsSender(logger).send(makeMessage());
      expect(result.status).toBe('SENT');
    });

    it('returns a sentAt Date', async () => {
      const { logger } = makeSpyLogger();
      const before = new Date();
      const result  = await new DevSmsSender(logger).send(makeMessage());
      const after   = new Date();

      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.sentAt).toBeInstanceOf(Date);
        expect(result.sentAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
        expect(result.sentAt.getTime()).toBeLessThanOrEqual(after.getTime());
      }
    });

    it('returns providerMessageId in the "dev-sms-<messageId>" format', async () => {
      const { logger } = makeSpyLogger();
      const result = await new DevSmsSender(logger).send(makeMessage({ messageId: 'abc-999' }));
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('dev-sms-abc-999');
      }
    });

    it('does not throw for a message without a body', async () => {
      const { logger } = makeSpyLogger();
      await expect(
        new DevSmsSender(logger).send(makeMessage({ body: undefined })),
      ).resolves.toMatchObject({ status: 'SENT' });
    });

    it('each call returns a unique providerMessageId based on messageId', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      const r1 = await sender.send(makeMessage({ messageId: 'id-1' }));
      const r2 = await sender.send(makeMessage({ messageId: 'id-2' }));

      expect(r1.status).toBe('SENT');
      expect(r2.status).toBe('SENT');
      if (r1.status === 'SENT' && r2.status === 'SENT') {
        expect(r1.providerMessageId).toBe('dev-sms-id-1');
        expect(r2.providerMessageId).toBe('dev-sms-id-2');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — structured logging
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send() — structured logging', () => {
    it('calls logger.info once per send', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage());
      expect(infoCalls).toHaveLength(1);
    });

    it('logs two info entries for two sends', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'a' }));
      await sender.send(makeMessage({ messageId: 'b' }));
      expect(infoCalls).toHaveLength(2);
    });

    it('log entry includes messageId', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ messageId: 'track-me' }));
      expect(infoCalls[0].context.messageId).toBe('track-me');
    });

    it('log entry includes recipient', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ recipient: '+821099998888' }));
      expect(infoCalls[0].context.recipient).toBe('+821099998888');
    });

    it('log entry includes triggeredBy', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ triggeredBy: 'TRADE_CANCELLED' }));
      expect(infoCalls[0].context.triggeredBy).toBe('TRADE_CANCELLED');
    });

    it('log entry includes correlationId', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ correlationId: 'corr-xyz' }));
      expect(infoCalls[0].context.correlationId).toBe('corr-xyz');
    });

    it('log entry includes channel', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage());
      expect(infoCalls[0].context.channel).toBe(NotificationChannel.SMS);
    });

    it('log entry includes bodyLength equal to body.length', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      const body = 'Hello world'; // 11 chars
      await new DevSmsSender(logger).send(makeMessage({ body }));
      expect(infoCalls[0].context.bodyLength).toBe(11);
    });

    it('log entry bodyLength is 0 when body is undefined', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ body: undefined }));
      expect(infoCalls[0].context.bodyLength).toBe(0);
    });

    it('log entry does NOT contain the body text itself', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      const body = 'sensitive-content-123';
      await new DevSmsSender(logger).send(makeMessage({ body }));
      const ctx = infoCalls[0].context;
      expect(Object.values(ctx)).not.toContain(body);
    });

    it('log entry includes providerMessageId', async () => {
      const { logger, infoCalls } = makeSpyLogger();
      await new DevSmsSender(logger).send(makeMessage({ messageId: 'x-99' }));
      expect(infoCalls[0].context.providerMessageId).toBe('dev-sms-x-99');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // sentMessages — in-memory accumulation
  // ═══════════════════════════════════════════════════════════════════════════

  describe('sentMessages', () => {
    it('is empty before any send', () => {
      const { logger } = makeSpyLogger();
      expect(new DevSmsSender(logger).sentMessages).toHaveLength(0);
    });

    it('contains one record after one send', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage());
      expect(sender.sentMessages).toHaveLength(1);
    });

    it('accumulates one record per send', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'a' }));
      await sender.send(makeMessage({ messageId: 'b' }));
      await sender.send(makeMessage({ messageId: 'c' }));
      expect(sender.sentMessages).toHaveLength(3);
    });

    it('record contains the correct messageId', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'check-id' }));
      expect(sender.sentMessages[0].messageId).toBe('check-id');
    });

    it('record contains the correct recipient', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ recipient: '+821055554444' }));
      expect(sender.sentMessages[0].recipient).toBe('+821055554444');
    });

    it('record contains the correct body', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ body: 'Test body' }));
      expect(sender.sentMessages[0].body).toBe('Test body');
    });

    it('record body is undefined when message.body is undefined', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ body: undefined }));
      expect(sender.sentMessages[0].body).toBeUndefined();
    });

    it('record contains the correct triggeredBy', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ triggeredBy: 'TRADE_CANCELLED' }));
      expect(sender.sentMessages[0].triggeredBy).toBe('TRADE_CANCELLED');
    });

    it('record contains the correct correlationId', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ correlationId: 'corr-abc' }));
      expect(sender.sentMessages[0].correlationId).toBe('corr-abc');
    });

    it('record contains providerMessageId in "dev-sms-<messageId>" format', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'target-id' }));
      expect(sender.sentMessages[0].providerMessageId).toBe('dev-sms-target-id');
    });

    it('record contains sentAt matching the result sentAt', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      const result = await sender.send(makeMessage({ messageId: 'time-test' }));
      const record = sender.sentMessages[0];
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(record.sentAt).toEqual(result.sentAt);
      }
    });

    it('records are returned in send order (oldest first)', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'first' }));
      await sender.send(makeMessage({ messageId: 'second' }));
      expect(sender.sentMessages[0].messageId).toBe('first');
      expect(sender.sentMessages[1].messageId).toBe('second');
    });

    it('sentMessages is a readonly view — the array reference is stable between sends', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      const view1 = sender.sentMessages;
      await sender.send(makeMessage({ messageId: 'x' }));
      const view2 = sender.sentMessages;
      // Same underlying array — both refs reflect the latest state
      expect(view1).toBe(view2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // sentCount
  // ═══════════════════════════════════════════════════════════════════════════

  describe('sentCount', () => {
    it('is 0 before any send', () => {
      const { logger } = makeSpyLogger();
      expect(new DevSmsSender(logger).sentCount).toBe(0);
    });

    it('increments by 1 per send', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage());
      expect(sender.sentCount).toBe(1);
      await sender.send(makeMessage());
      expect(sender.sentCount).toBe(2);
    });

    it('equals sentMessages.length at all times', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'a' }));
      await sender.send(makeMessage({ messageId: 'b' }));
      expect(sender.sentCount).toBe(sender.sentMessages.length);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // clear()
  // ═══════════════════════════════════════════════════════════════════════════

  describe('clear()', () => {
    it('resets sentCount to 0', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage());
      await sender.send(makeMessage());
      sender.clear();
      expect(sender.sentCount).toBe(0);
    });

    it('resets sentMessages to empty', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage());
      sender.clear();
      expect(sender.sentMessages).toHaveLength(0);
    });

    it('does not affect sends after clear', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage({ messageId: 'before' }));
      sender.clear();
      await sender.send(makeMessage({ messageId: 'after' }));
      expect(sender.sentCount).toBe(1);
      expect(sender.sentMessages[0].messageId).toBe('after');
    });

    it('calling clear on an empty sender does not throw', () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      expect(() => sender.clear()).not.toThrow();
    });

    it('multiple clears are safe', async () => {
      const { logger } = makeSpyLogger();
      const sender = new DevSmsSender(logger);
      await sender.send(makeMessage());
      sender.clear();
      sender.clear();
      expect(sender.sentCount).toBe(0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Never throws
  // ═══════════════════════════════════════════════════════════════════════════

  describe('never throws', () => {
    it('resolves for a minimal SMS message', async () => {
      const { logger } = makeSpyLogger();
      await expect(new DevSmsSender(logger).send(makeMessage())).resolves.toBeDefined();
    });

    it('resolves for a message with no body', async () => {
      const { logger } = makeSpyLogger();
      await expect(
        new DevSmsSender(logger).send(makeMessage({ body: undefined })),
      ).resolves.toMatchObject({ status: 'SENT' });
    });

    it('resolves when a Biztalk-shaped message is passed', async () => {
      // DevSmsSender does not validate channel consistency — the router does.
      const { logger } = makeSpyLogger();
      await expect(
        new DevSmsSender(logger).send(
          makeMessage({
            channel:        NotificationChannel.BIZTALK,
            templateId:     'tmpl-001',
            templateParams: { key: 'value' },
            body:           undefined,
          }),
        ),
      ).resolves.toMatchObject({ status: 'SENT' });
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Default logger (no constructor arg)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('default logger', () => {
    it('can be constructed without a logger argument', () => {
      // Uses the application root logger — just verify construction does not throw.
      expect(() => new DevSmsSender()).not.toThrow();
    });

    it('still returns SENT when constructed without a logger', async () => {
      const sender = new DevSmsSender();
      const result = await sender.send(makeMessage());
      expect(result.status).toBe('SENT');
    });
  });
});
