import { TradeCancelledNotificationHandler }  from './TradeCancelledNotificationHandler';
import { InMemoryNotificationLogRepository }  from '../../infrastructure/persistence/InMemoryNotificationLogRepository';
import { StubBiztalkSender }                 from '../../infrastructure/senders/StubBiztalkSender';
import { StubNotificationRecipientResolver } from '../../infrastructure/resolvers/StubNotificationRecipientResolver';
import { ChannelRoutingNotificationSender }  from '../services/ChannelRoutingNotificationSender';
import { TradeCancellationApplicationEvent } from '../../../../application/events/TradeCancellationApplicationEvent';
import { TradeState }                        from '../../../../domains/trade/domain/enums/TradeState.enum';
import { PaymentMethod }                     from '../../../../domains/payment/domain/enums/PaymentMethod.enum';
import { NotificationChannel }               from '../../domain/enums/NotificationChannel.enum';
import { NotificationStatus }                from '../../domain/enums/NotificationStatus.enum';
import { INotificationSender }               from '../../domain/service/INotificationSender';
import { NotificationSendResult }            from '../../domain/service/NotificationSendResult';

// ─── Factory helpers ──────────────────────────────────────────────────────────

function makeEvent(
  overrides: Partial<{
    tradeId:            string;
    buyerId:            string;
    sellerId:           string;
    cancelledFromState: TradeState;
    reason:             string;
    correlationId:      string;
    refund?: {
      method:    PaymentMethod;
      amount:    number;
      currency:  string;
      reference: string;
    };
  }> = {},
): TradeCancellationApplicationEvent {
  return new TradeCancellationApplicationEvent({
    tradeId:            overrides.tradeId            ?? 'trade-001',
    buyerId:            overrides.buyerId             ?? 'buyer-001',
    sellerId:           overrides.sellerId            ?? 'seller-001',
    cancelledAt:        new Date('2025-01-15T12:00:00Z'),
    cancelledFromState: overrides.cancelledFromState  ?? TradeState.IN_PAYMENT,
    reason:             overrides.reason              ?? 'Buyer requested cancellation',
    correlationId:      overrides.correlationId       ?? 'corr-001',
    refund:             overrides.refund,
  });
}

function makeHandler(overrides: {
  sender?:  INotificationSender;
  logRepo?: InMemoryNotificationLogRepository;
} = {}): {
  handler: TradeCancelledNotificationHandler;
  logRepo: InMemoryNotificationLogRepository;
} {
  const logRepo  = overrides.logRepo ?? new InMemoryNotificationLogRepository();
  const resolver = new StubNotificationRecipientResolver();

  let sender: INotificationSender;
  if (overrides.sender) {
    sender = overrides.sender;
  } else {
    const routing = new ChannelRoutingNotificationSender();
    routing.register(new StubBiztalkSender());
    sender = routing;
  }

  const handler = new TradeCancelledNotificationHandler(sender, logRepo, resolver);
  return { handler, logRepo };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('TradeCancelledNotificationHandler', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // eventType
  // ═══════════════════════════════════════════════════════════════════════════

  describe('eventType', () => {
    it('is "application.trade.cancellation"', () => {
      const { handler } = makeHandler();
      expect(handler.eventType).toBe('application.trade.cancellation');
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

      const recipients = logRepo.all.map((m) => m.recipient);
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
    it('uses "trade-cancelled-buyer" template for the buyer', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ buyerId: 'buyer-001', sellerId: 'seller-001' });
      await handler.handle(event);

      const buyerMsg = logRepo.all.find((m) => m.recipient === 'buyer-001');
      expect(buyerMsg?.templateId).toBe('trade-cancelled-buyer');
    });

    it('uses "trade-cancelled-seller" template for the seller', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ buyerId: 'buyer-001', sellerId: 'seller-001' });
      await handler.handle(event);

      const sellerMsg = logRepo.all.find((m) => m.recipient === 'seller-001');
      expect(sellerMsg?.templateId).toBe('trade-cancelled-seller');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Template params
  // ═══════════════════════════════════════════════════════════════════════════

  describe('templateParams', () => {
    it('includes tradeId in both notifications', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ tradeId: 'trade-888' });
      await handler.handle(event);
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.tradeId).toBe('trade-888');
      }
    });

    it('includes reason in both notifications', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ reason: 'Out of stock' });
      await handler.handle(event);
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.reason).toBe('Out of stock');
      }
    });

    it('includes refundAmount as "0" when no refund', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent()); // no refund
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.refundAmount).toBe('0');
      }
    });

    it('includes refundAmount as string when refund is present', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({
        refund: { method: PaymentMethod.MILEAGE, amount: 30_000, currency: 'KRW', reference: 'res-xyz' },
      });
      await handler.handle(event);
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.refundAmount).toBe('30000');
      }
    });

    it('includes currency from refund when present', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({
        refund: { method: PaymentMethod.MILEAGE, amount: 10_000, currency: 'KRW', reference: 'res-001' },
      });
      await handler.handle(event);
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.currency).toBe('KRW');
      }
    });

    it('includes empty string for currency when no refund', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      for (const msg of logRepo.all) {
        expect(msg.templateParams?.currency).toBe('');
      }
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Outcome fields — successful send
  // ═══════════════════════════════════════════════════════════════════════════

  describe('outcome — successful send', () => {
    it('records status SENT for both messages when the sender succeeds', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.status === NotificationStatus.SENT)).toBe(true);
    });

    it('records sentAt from the sender result', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.sentAt instanceof Date)).toBe(true);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Outcome fields — failed send
  // ═══════════════════════════════════════════════════════════════════════════

  describe('outcome — failed send', () => {
    it('records status FAILED when the sender returns FAILED', async () => {
      const failingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          return { status: 'FAILED', reason: 'timeout' };
        },
      };
      const { handler, logRepo } = makeHandler({ sender: failingSender });
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.status === NotificationStatus.FAILED)).toBe(true);
    });

    it('does not throw when the sender throws — logs FAILED instead', async () => {
      const throwingSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          throw new Error('network error');
        },
      };
      const { handler, logRepo } = makeHandler({ sender: throwingSender });
      await expect(handler.handle(makeEvent())).resolves.toBeUndefined();
      expect(logRepo.size).toBe(2);
      expect(logRepo.all.every((m) => m.status === NotificationStatus.FAILED)).toBe(true);
    });

    it('continues to send seller notification when buyer send throws', async () => {
      let calls = 0;
      const partialFailSender: INotificationSender = {
        async send(): Promise<NotificationSendResult> {
          calls++;
          if (calls === 1) throw new Error('buyer send failed');
          return { status: 'SENT', sentAt: new Date(), providerMessageId: 'ok-seller' };
        },
      };
      const { handler, logRepo } = makeHandler({ sender: partialFailSender });
      const event = makeEvent({ buyerId: 'buyer-fail', sellerId: 'seller-ok' });
      await handler.handle(event);

      expect(logRepo.size).toBe(2);
      const buyerMsg  = logRepo.all.find((m) => m.recipient === 'buyer-fail');
      const sellerMsg = logRepo.all.find((m) => m.recipient === 'seller-ok');
      expect(buyerMsg?.status).toBe(NotificationStatus.FAILED);
      expect(sellerMsg?.status).toBe(NotificationStatus.SENT);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Common fields
  // ═══════════════════════════════════════════════════════════════════════════

  describe('common fields', () => {
    it('sets triggeredBy to "TRADE_CANCELLED"', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      expect(logRepo.all.every((m) => m.triggeredBy === 'TRADE_CANCELLED')).toBe(true);
    });

    it('sets correlationId from the event', async () => {
      const { handler, logRepo } = makeHandler();
      const event = makeEvent({ correlationId: 'corr-cancel-test' });
      await handler.handle(event);
      expect(logRepo.all.every((m) => m.correlationId === 'corr-cancel-test')).toBe(true);
    });

    it('assigns a unique messageId to each notification', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent());
      const ids = logRepo.all.map((m) => m.messageId);
      expect(new Set(ids).size).toBe(2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Multiple events (separate instances are independent)
  // ═══════════════════════════════════════════════════════════════════════════

  describe('multiple events', () => {
    it('logs 4 notifications for 2 events on the same handler', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent({ correlationId: 'corr-A' }));
      await handler.handle(makeEvent({ correlationId: 'corr-B' }));
      expect(logRepo.size).toBe(4);
    });

    it('can query each event\'s notifications by correlationId independently', async () => {
      const { handler, logRepo } = makeHandler();
      await handler.handle(makeEvent({ correlationId: 'corr-A' }));
      await handler.handle(makeEvent({ correlationId: 'corr-B' }));

      const forA = await logRepo.findByCorrelationId('corr-A');
      const forB = await logRepo.findByCorrelationId('corr-B');
      expect(forA).toHaveLength(2);
      expect(forB).toHaveLength(2);
    });
  });
});
