import {
  ChannelRoutingNotificationSender,
  SenderNotRegisteredException,
} from './ChannelRoutingNotificationSender';
import { StubSmsSender }       from '../../infrastructure/senders/StubSmsSender';
import { StubBiztalkSender }   from '../../infrastructure/senders/StubBiztalkSender';
import { ISmsSender }          from '../../domain/service/ISmsSender';
import { IBiztalkSender }      from '../../domain/service/IBiztalkSender';
import { NotificationChannel } from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }  from '../../domain/enums/NotificationStatus.enum';
import { NotificationMessage } from '../../domain/model/NotificationMessage';
import { NotificationSendResult } from '../../domain/service/NotificationSendResult';

// ─── Factory ──────────────────────────────────────────────────────────────────

function makeMessage(overrides: Partial<NotificationMessage> = {}): NotificationMessage {
  return {
    messageId:     'msg-001',
    channel:       NotificationChannel.SMS,
    recipient:     '+821012345678',
    triggeredBy:   'TRADE_COMPLETED',
    correlationId: 'corr-001',
    createdAt:     new Date(),
    body:          'Your trade is complete.',
    status:        NotificationStatus.SENT,
    ...overrides,
  };
}

// ─── Controlled stub sender factory ──────────────────────────────────────────

/** Build a stub ISmsSender whose send() returns the specified result. */
function makeSmsSenderWith(result: NotificationSendResult): ISmsSender & { callCount: number } {
  return {
    channel:   NotificationChannel.SMS,
    callCount: 0,
    async send(_message: NotificationMessage): Promise<NotificationSendResult> {
      this.callCount++;
      return result;
    },
  };
}

/** Build a stub IBiztalkSender whose send() returns the specified result. */
function makeBiztalkSenderWith(result: NotificationSendResult): IBiztalkSender & { callCount: number } {
  return {
    channel:   NotificationChannel.BIZTALK,
    callCount: 0,
    async send(_message: NotificationMessage): Promise<NotificationSendResult> {
      this.callCount++;
      return result;
    },
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('ChannelRoutingNotificationSender', () => {
  let router: ChannelRoutingNotificationSender;

  beforeEach(() => {
    router = new ChannelRoutingNotificationSender();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // register()
  // ═══════════════════════════════════════════════════════════════════════════

  describe('register()', () => {
    it('registers an SMS sender without throwing', () => {
      expect(() => router.register(new StubSmsSender())).not.toThrow();
    });

    it('registers a Biztalk sender without throwing', () => {
      expect(() => router.register(new StubBiztalkSender())).not.toThrow();
    });

    it('throws when registering a second sender for the same channel', () => {
      router.register(new StubSmsSender());
      expect(() => router.register(new StubSmsSender())).toThrow(
        /already registered/i,
      );
    });

    it('allows registering SMS and Biztalk senders together (different channels)', () => {
      router.register(new StubSmsSender());
      expect(() => router.register(new StubBiztalkSender())).not.toThrow();
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // isRegistered()
  // ═══════════════════════════════════════════════════════════════════════════

  describe('isRegistered()', () => {
    it('returns false when no sender is registered', () => {
      expect(router.isRegistered(NotificationChannel.SMS)).toBe(false);
    });

    it('returns true after registering the SMS sender', () => {
      router.register(new StubSmsSender());
      expect(router.isRegistered(NotificationChannel.SMS)).toBe(true);
    });

    it('returns true after registering the Biztalk sender', () => {
      router.register(new StubBiztalkSender());
      expect(router.isRegistered(NotificationChannel.BIZTALK)).toBe(true);
    });

    it('returns false for Biztalk when only SMS is registered', () => {
      router.register(new StubSmsSender());
      expect(router.isRegistered(NotificationChannel.BIZTALK)).toBe(false);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // allSenders()
  // ═══════════════════════════════════════════════════════════════════════════

  describe('allSenders()', () => {
    it('returns empty array when no senders are registered', () => {
      expect(router.allSenders()).toHaveLength(0);
    });

    it('returns one sender after one registration', () => {
      router.register(new StubSmsSender());
      expect(router.allSenders()).toHaveLength(1);
    });

    it('returns two senders after two registrations', () => {
      router.register(new StubSmsSender());
      router.register(new StubBiztalkSender());
      expect(router.allSenders()).toHaveLength(2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — routing to SMS
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send() → SMS', () => {
    it('routes an SMS message to the SMS sender', async () => {
      const smsSender = makeSmsSenderWith({ status: 'SENT', sentAt: new Date() });
      router.register(smsSender);
      router.register(new StubBiztalkSender());

      await router.send(makeMessage({ channel: NotificationChannel.SMS }));

      expect(smsSender.callCount).toBe(1);
    });

    it('does NOT call the Biztalk sender for an SMS message', async () => {
      const biztalkSender = makeBiztalkSenderWith({ status: 'SENT', sentAt: new Date() });
      router.register(new StubSmsSender());
      router.register(biztalkSender);

      await router.send(makeMessage({ channel: NotificationChannel.SMS }));

      expect(biztalkSender.callCount).toBe(0);
    });

    it('returns the result from the SMS sender', async () => {
      const sentAt = new Date();
      const smsSender = makeSmsSenderWith({ status: 'SENT', sentAt, providerMessageId: 'prov-001' });
      router.register(smsSender);

      const result = await router.send(makeMessage({ channel: NotificationChannel.SMS }));

      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('prov-001');
      }
    });

    it('propagates a FAILED result from the SMS sender', async () => {
      router.register(makeSmsSenderWith({ status: 'FAILED', reason: 'provider error' }));

      const result = await router.send(makeMessage({ channel: NotificationChannel.SMS }));

      expect(result.status).toBe('FAILED');
      if (result.status === 'FAILED') {
        expect(result.reason).toBe('provider error');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — routing to Biztalk
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send() → Biztalk', () => {
    it('routes a Biztalk message to the Biztalk sender', async () => {
      const biztalkSender = makeBiztalkSenderWith({ status: 'SENT', sentAt: new Date() });
      router.register(new StubSmsSender());
      router.register(biztalkSender);

      await router.send(
        makeMessage({
          channel:        NotificationChannel.BIZTALK,
          templateId:     'trade-complete',
          templateParams: { tradeId: 'TRD-001' },
        }),
      );

      expect(biztalkSender.callCount).toBe(1);
    });

    it('does NOT call the SMS sender for a Biztalk message', async () => {
      const smsSender = makeSmsSenderWith({ status: 'SENT', sentAt: new Date() });
      router.register(smsSender);
      router.register(new StubBiztalkSender());

      await router.send(makeMessage({ channel: NotificationChannel.BIZTALK }));

      expect(smsSender.callCount).toBe(0);
    });

    it('returns the result from the Biztalk sender', async () => {
      router.register(makeBiztalkSenderWith({ status: 'SENT', sentAt: new Date(), providerMessageId: 'biz-prov-001' }));

      const result = await router.send(makeMessage({ channel: NotificationChannel.BIZTALK }));

      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('biz-prov-001');
      }
    });

    it('propagates a FAILED result from the Biztalk sender', async () => {
      router.register(makeBiztalkSenderWith({ status: 'FAILED', reason: 'template not approved' }));

      const result = await router.send(makeMessage({ channel: NotificationChannel.BIZTALK }));

      expect(result.status).toBe('FAILED');
      if (result.status === 'FAILED') {
        expect(result.reason).toBe('template not approved');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // send() — SenderNotRegisteredException
  // ═══════════════════════════════════════════════════════════════════════════

  describe('send() — SenderNotRegisteredException', () => {
    it('throws SenderNotRegisteredException when no sender is registered', async () => {
      await expect(
        router.send(makeMessage({ channel: NotificationChannel.SMS })),
      ).rejects.toThrow(SenderNotRegisteredException);
    });

    it('throws when only the Biztalk sender is registered and SMS is requested', async () => {
      router.register(new StubBiztalkSender());

      await expect(
        router.send(makeMessage({ channel: NotificationChannel.SMS })),
      ).rejects.toThrow(SenderNotRegisteredException);
    });

    it('throws when only the SMS sender is registered and Biztalk is requested', async () => {
      router.register(new StubSmsSender());

      await expect(
        router.send(makeMessage({ channel: NotificationChannel.BIZTALK })),
      ).rejects.toThrow(SenderNotRegisteredException);
    });

    it('error message includes the channel name', async () => {
      try {
        await router.send(makeMessage({ channel: NotificationChannel.SMS }));
        fail('expected throw');
      } catch (err) {
        expect((err as Error).message).toContain('SMS');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Integration: StubSmsSender + StubBiztalkSender
  // ═══════════════════════════════════════════════════════════════════════════

  describe('integration: stub senders', () => {
    beforeEach(() => {
      router.register(new StubSmsSender());
      router.register(new StubBiztalkSender());
    });

    it('sends an SMS message and returns SENT', async () => {
      const result = await router.send(makeMessage({ channel: NotificationChannel.SMS }));
      expect(result.status).toBe('SENT');
    });

    it('sends a Biztalk message and returns SENT', async () => {
      const result = await router.send(
        makeMessage({ channel: NotificationChannel.BIZTALK }),
      );
      expect(result.status).toBe('SENT');
    });

    it('SMS providerMessageId uses stub-sms- prefix', async () => {
      const result = await router.send(
        makeMessage({ channel: NotificationChannel.SMS, messageId: 'my-msg' }),
      );
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('stub-sms-my-msg');
      }
    });

    it('Biztalk providerMessageId uses stub-biztalk- prefix', async () => {
      const result = await router.send(
        makeMessage({ channel: NotificationChannel.BIZTALK, messageId: 'my-msg' }),
      );
      expect(result.status).toBe('SENT');
      if (result.status === 'SENT') {
        expect(result.providerMessageId).toBe('stub-biztalk-my-msg');
      }
    });
  });
});
