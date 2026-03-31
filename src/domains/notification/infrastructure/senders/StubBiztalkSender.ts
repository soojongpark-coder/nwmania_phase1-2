import { NotificationChannel }    from '../../domain/enums/NotificationChannel.enum';
import { NotificationMessage }    from '../../domain/model/NotificationMessage';
import { IBiztalkSender }         from '../../domain/service/IBiztalkSender';
import { NotificationSendResult } from '../../domain/service/NotificationSendResult';

/**
 * StubBiztalkSender — Phase 1 no-op implementation of IBiztalkSender.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Stands in for a real Biztalk (KakaoTalk Alimtalk) provider (NAVER Cloud
 *   Platform Biztalk, NHN Cloud) during Phase 1 development and testing.
 *   Does NOT make any network calls or validate template IDs.
 *
 *   Every call returns SENT immediately with a deterministic fake
 *   `providerMessageId` so callers can verify the result shape.
 *
 * ─── Phase 2 replacement ──────────────────────────────────────────────────────
 *
 *   Replace with a concrete provider implementation:
 *
 *   @example
 *   // src/domains/notification/infrastructure/senders/NcpBiztalkSender.ts
 *   export class NcpBiztalkSender implements IBiztalkSender {
 *     constructor(private readonly _client: NcpBiztalkClient) {}
 *     readonly channel = NotificationChannel.BIZTALK;
 *
 *     async send(message: NotificationMessage): Promise<NotificationSendResult> {
 *       const response = await this._client.sendAlimtalk({
 *         to:             message.recipient,
 *         templateCode:   message.templateId ?? '',
 *         templateParams: message.templateParams ?? {},
 *         failoverBody:   message.body,  // SMS fallback if KakaoTalk not installed
 *       });
 *       if (response.code === 'success') {
 *         return { status: 'SENT', sentAt: new Date(), providerMessageId: response.msgId };
 *       }
 *       return { status: 'FAILED', reason: response.message };
 *     }
 *   }
 *
 *   Then register NcpBiztalkSender instead of StubBiztalkSender in the DI container.
 *   No changes to INotificationSender, ChannelRoutingNotificationSender, or any
 *   application-layer caller are required.
 *
 * ─── Behaviour ────────────────────────────────────────────────────────────────
 *
 *   - Always returns { status: 'SENT', sentAt: new Date(), providerMessageId: 'stub-biztalk-<messageId>' }.
 *   - Never throws.
 *   - Does NOT validate that `templateId` or `templateParams` are present.
 */
export class StubBiztalkSender implements IBiztalkSender {
  readonly channel = NotificationChannel.BIZTALK;

  async send(message: NotificationMessage): Promise<NotificationSendResult> {
    return {
      status:             'SENT',
      sentAt:              new Date(),
      providerMessageId:  `stub-biztalk-${message.messageId}`,
    };
  }
}
