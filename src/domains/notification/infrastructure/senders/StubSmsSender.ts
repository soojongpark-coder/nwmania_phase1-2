import { NotificationChannel }    from '../../domain/enums/NotificationChannel.enum';
import { NotificationMessage }    from '../../domain/model/NotificationMessage';
import { ISmsSender }             from '../../domain/service/ISmsSender';
import { NotificationSendResult } from '../../domain/service/NotificationSendResult';

/**
 * StubSmsSender — Phase 1 no-op implementation of ISmsSender.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Stands in for a real SMS provider (NCP SMS, NHN Cloud, Twilio) during
 *   Phase 1 development and testing. Does NOT make any network calls.
 *
 *   Every call returns SENT immediately with a deterministic fake
 *   `providerMessageId` so callers can verify the result shape without
 *   mocking the network layer.
 *
 * ─── Phase 2 replacement ──────────────────────────────────────────────────────
 *
 *   Replace with a concrete provider implementation:
 *
 *   @example
 *   // src/domains/notification/infrastructure/senders/NcpSmsSender.ts
 *   export class NcpSmsSender implements ISmsSender {
 *     constructor(private readonly _client: NcpSmsClient) {}
 *     readonly channel = NotificationChannel.SMS;
 *
 *     async send(message: NotificationMessage): Promise<NotificationSendResult> {
 *       const response = await this._client.sendSms({
 *         to:   message.recipient,
 *         text: message.body ?? '',
 *       });
 *       if (response.status === 202) {
 *         return { status: 'SENT', sentAt: new Date(), providerMessageId: response.messageId };
 *       }
 *       return { status: 'FAILED', reason: response.errorMessage };
 *     }
 *   }
 *
 *   Then register NcpSmsSender instead of StubSmsSender in the DI container.
 *   No changes to INotificationSender, ChannelRoutingNotificationSender, or any
 *   application-layer caller are required.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Always returns { status: 'SENT', sentAt: new Date(), providerMessageId: 'stub-sms-<messageId>' }.
 *   - Never throws.
 *   - Does NOT validate that `message.body` is present (the caller is responsible).
 */
export class StubSmsSender implements ISmsSender {
  readonly channel = NotificationChannel.SMS;

  async send(message: NotificationMessage): Promise<NotificationSendResult> {
    return {
      status:             'SENT',
      sentAt:              new Date(),
      providerMessageId:  `stub-sms-${message.messageId}`,
    };
  }
}
