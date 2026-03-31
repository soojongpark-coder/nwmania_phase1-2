import { NotificationChannel }    from '../enums/NotificationChannel.enum';
import { NotificationMessage }    from '../model/NotificationMessage';
import { NotificationSendResult } from './NotificationSendResult';

/**
 * IBiztalkSender — contract for delivering a KakaoTalk Alimtalk notification.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Channel-specific sender interface for KakaoTalk Alimtalk (branded business
 *   messages). Used internally by ChannelRoutingNotificationSender when
 *   `message.channel === BIZTALK`. Application services interact with
 *   INotificationSender; the routing layer handles dispatch.
 *
 * ─── Content contract ─────────────────────────────────────────────────────────
 *
 *   Implementations MUST read:
 *     - `message.templateId`     — pre-approved Alimtalk template ID.
 *     - `message.templateParams` — values for template variable slots.
 *     - `message.recipient`      — E.164 phone number.
 *
 *   Implementations SHOULD read `message.body` as the fallback SMS text when
 *   the recipient's device does not have KakaoTalk installed (carrier downgrade).
 *   If `body` is absent, the provider may reject the message or omit the fallback.
 *
 * ─── Template approval ────────────────────────────────────────────────────────
 *
 *   All Alimtalk templates must be pre-approved by Kakao before use. Unapproved
 *   templates return a provider error (captured as FAILED). Maintain a central
 *   registry of approved template IDs and their required param keys.
 *
 * ─── Channel discriminant ─────────────────────────────────────────────────────
 *
 *   The `channel` readonly property allows ChannelRoutingNotificationSender to
 *   register and look up senders by channel without instanceof checks.
 *
 * ─── Phase 2 providers ────────────────────────────────────────────────────────
 *
 *   - NcpBiztalkSender — NAVER Cloud Platform KakaoTalk Alimtalk API.
 *   - NhnBiztalkSender — NHN Cloud Alimtalk API.
 *
 * ─── Phase 1 implementation ───────────────────────────────────────────────────
 *
 *   StubBiztalkSender — always returns SENT. No real API call.
 */
export interface IBiztalkSender {
  /** Discriminant for channel-based routing. Always NotificationChannel.BIZTALK. */
  readonly channel: NotificationChannel.BIZTALK;

  /**
   * Send a KakaoTalk Alimtalk notification to `message.recipient`.
   *
   * @param message  NotificationMessage with `channel === BIZTALK`,
   *                 `templateId` set, and `templateParams` populated.
   * @returns        NotificationSendResult (SENT or FAILED).
   * @throws         Infrastructure errors only (HTTP timeout, invalid credentials,
   *                 unapproved template).
   */
  send(message: NotificationMessage): Promise<NotificationSendResult>;
}
