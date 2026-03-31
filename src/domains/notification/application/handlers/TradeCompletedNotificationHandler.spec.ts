import { TradeCompletedNotificationHandler } from './TradeCompletedNotificationHandler';
import { InMemoryNotificationLogRepository } from '../../infrastructure/persistence/InMemoryNotificationLogRepository';
import { StubBiztalkSender }                from '../../infrastructure/senders/StubBiztalkSender';
import { StubNotificationRecipientResolver } from '../../infrastructure/resolvers/StubNotificationRecipientResolver';
import { ChannelRoutingNotificationSender } from '../services/ChannelRoutingNotificationSender';
import { TradeCompletionApplicationEvent }  from '../../../../application/events/TradeCompletionApplicationEvent';
import { NotificationChannel }              from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }               from '../../domain/enums/NotificationStatus.enum';
import { INotificationSender }              from '../../domain/service/INotificationSender';
import { NotificationMessage }              from '../../domain/model/NotificationMessage';
import { NotificationSendResult }           from '../../domain/service/NotificationSendResult';

// ─── Factory helpers ──────────────────────────────────────────────────────────

function makeEvent(
  overrides: Partial<{
    tradeId:       string;
    buyerId:       string;
    sellerId:      string;
    settledAmount: number;
    currency:      string;
    walletId:      string;
    reservationId: string;
    correlationId: string;
  }> = {},
): TradeCompletionApplicationEvent {
  return new TradeCompletionApplicationEvent({
    tradeId:       overrides.tradeId       ?? 'trade-001',
    buyerId:       overrides.buyerId       ?? 'buyer-001',
    sellerId:      overrides.sellerId      ?? 'seller-001',
    completedAt:   new Date('2025-01-15T10:00:00Z'),
    walletId:      overrides.walletId      ?? 'wallet-001',
    reservationId: overrides.reservationId ?? 'res-001',
    settledAmount: overrides.settledAmount ?? 50_000,
    currency:      overrides.currency      ?? 'KRW',
    correlationId: overrides.correlationId ?? 'corr-001',
  });
}

function makeHandler(overrides: {
  sender?:   INotificationSender;
  logRepo?:  InMemoryNotificationLogRepository;
  resolver?: StubNotificationRecipientResolver;
} = {}): {
  handler: TradeCompletedNotificationHandler;
  logRepo: InMemoryNotificationLogRepository;
  resolver: StubNotificationRecipientResolver;
  sender: INotificationSender;
} {
  const logRepo   = overrides.logRepo   ?? new InMemoryNotificationLogRepository();
  const resolver  = overrides.resolver  ?? new StubNotificationRecipientResolver();

  let sender: INotificationSender;
  if (overrides.sender) {
    sender = overrides.sender;
  } else {
    const routing = new ChannelRoutingNotificationSender();
    routing.register(new StubBiztalkSender());
    sender = routing;
  }

  const handler = new TradeCompletedNotificationHandler(sender, logRepo, resolver);
  return { handler, logRepo, resolver, sender };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('TradeCompletedNotificationHandler', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // eventType
  // ═══════════════════════════════════════════════════════════════════════════

  describe('eventType', () => {
    it('is "application.trade.completion"', () => {
      const { handler } = makeHandler();
      expect(handler.eventType).toBe('application.trade.completion');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Notification count
  // ═══════════════════════════════════════════════════════════════════════════

  describe('notification count', () => {
    it('logs exactly two notifications per event (buyer + seller)', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.size).toBe(2);
    });

    it('sends one notification to the buyer and one to the seller', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ buyerId: 'buyer-xyz', sellerId: 'seller-xyz' });
      await handler.handle(event);

      const all = logRepo.all;
      const recipients = all.map((m) => m.recipient);
      // StubNotificationRecipientResolver returns userId as phone placeholder
      expect(recipients).toContain('buyer-xyz');
      expect(recipients).toContain('seller-xyz');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Channel
  // ═══════════════════════════════════════════════════════════════════════════

  describe('channel', () => {
    it('uses BIZTALK channel for both notifications', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      const channels = logRepo.all.map((m) => m.channel);
      expect(channels).toEqual([NotificationChannel.BIZTALK, NotificationChannel.BIZTALK]);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Templates
  // ═══════════════════════════════════════════════════════════════════════════

  describe('templates', () => {
    it('uses "trade-completed-buyer" template for the buyer', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ buyerId: 'buyer-001', sellerId: 'seller-001' });
      await handler.handle(event);

      const buyerMsg = logRepo.all.find((m) => m.recipient === 'buyer-001');
      expect(buyerMsg?.templateId).toBe('trade-completed-buyer');
    });

    it('uses "trade-completed-seller" template for the seller', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ buyerId: 'buyer-001', sellerId: 'seller-001' });
      await handler.handle(event);

      const sellerMsg = logRepo.all.find((m) => m.recipient === 'seller-001');
      expect(sellerMsg?.templateId).toBe('trade-completed-seller');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Template params
  // ═══════════════════════════════════════════════════════════════════════════

  describe('templateParams', () => {
    it('includes tradeId in both notifications', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ tradeId: 'trade-999' });
      await handler.handle(event);

      for (const msg of logRepo.all) {
        expect(msg.templateParams?.tradeId).toBe('trade-999');
      }
    });

    it('includes settledAmount as a string', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ settledAmount: 75_000 });
      await handler.handle(event);

      for (const msg of logRepo.all) {
        expect(msg.templateParams?.amount).toBe('75000');
      }
    });

    it('includes currency', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ currency: 'KRW' });
      await handler.handle(event);

      for (const msg of logRepo.all) {
        expect(msg.templateParams?.currency).toBe('KRW');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Outcome fields — successful send
  // ═══════════════════════════════════════════════════════════════════════════

  describe('outcome — successful send', () => {
    it('records status SENT when the sender succeeds', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.status === NotificationStatus.SENT)).toBe(true);
    });

    it('records sentAt from the sender result', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.sentAt instanceof Date)).toBe(true);
    });

    it('records providerMessageId from the sender result', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => typeof m.providerMessageId === 'string')).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Outcome fields — failed send
  // ═══════════════════════════════════════════════════════════════════════════

  describe('outcome — failed send', () => {
    it('records status FAILED when the sender returns FAILED', async () => {
      const failingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          return { status: 'FAILED', reason: 'provider unavailable' };
        },
      };
      const { handler, logRepo } = makeHandler({ sender: failingSender });
      await handler.handle(makeEvent());

      expect(logRepo.all.every((m) => m.status === NotificationStatus.FAILED)).toBe(true);
    });

    it('records failureReason when the sender returns FAILED', async () => {
      const failingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          return { status: 'FAILED', reason: 'rate limit exceeded' };
        },
      };
      const { handler, logRepo } = makeHandler({ sender: failingSender });
      await handler.handle(makeEvent());

      expect(logRepo.all.every((m) => m.failureReason === 'rate limit exceeded')).toBe(true);
    });

    it('records status FAILED when the sender throws', async () => {
      const throwingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          throw new Error('network timeout');
        },
      };
      const { handler, logRepo } = makeHandler({ sender: throwingSender });

      // handler should NOT throw — it catches send errors internally
      await expect(handler.handle(makeEvent())).resolves.toBeUndefined();
      expect(logRepo.size).toBe(2);
      expect(logRepo.all.every((m) => m.status === NotificationStatus.FAILED)).toBe(true);
    });

    it('records the thrown error message as failureReason', async () => {
      const throwingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          throw new Error('DNS failure');
        },
      };
      const { handler, logRepo } = makeHandler({ sender: throwingSender });
      await handler.handle(makeEvent());

      expect(logRepo.all.every((m) => m.failureReason === 'DNS failure')).toBe(true);
    });

    it('continues to send the seller notification if the buyer notification sender throws', async () => {
      let callCount = 0;
      const partialFailSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          callCount++;
          if (callCount === 1) throw new Error('first call fails');
          return { status: 'SENT', sentAt: new Date(), providerMessageId: 'ok' };
        },
      };
      const { handler, logRepo } = makeHandler({ sender: partialFailSender });
      await handler.handle(makeEvent({ buyerId: 'buyer-x', sellerId: 'seller-x' }));

      expect(logRepo.size).toBe(2);
      const failedMsg = logRepo.all.find((m) => m.status === NotificationStatus.FAILED);
      const sentMsg   = logRepo.all.find((m) => m.status === NotificationStatus.SENT);
      expect(failedMsg?.recipient).toBe('buyer-x');
      expect(sentMsg?.recipient).toBe('seller-x');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Common fields
  // ═══════════════════════════════════════════════════════════════════════════

  describe('common fields', () => {
    it('sets triggeredBy to "TRADE_COMPLETED"', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.triggeredBy === 'TRADE_COMPLETED')).toBe(true);
    });

    it('sets correlationId from the event', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ correlationId: 'corr-xyz' });
      await handler.handle(event);
      expect(logRepo.all.every((m) => m.correlationId === 'corr-xyz')).toBe(true);
    });

    it('assigns a unique messageId to each notification', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      const ids = logRepo.all.map((m) => m.messageId);
      expect(new Set(ids).size).toBe(2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // correlationId query
  // ═══════════════════════════════════════════════════════════════════════════

  describe('findByCorrelationId', () => {
    it('returns both notifications by correlationId', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ correlationId: 'corr-find-test' });
      await handler.handle(event);

      const found = await logRepo.findByCorrelationId('corr-find-test');
      expect(found).toHaveLength(2);
    });
  });
});
