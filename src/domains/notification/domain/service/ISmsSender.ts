import { NotificationChannel }    from '../enums/NotificationChannel.enum';
import { NotificationMessage }    from '../model/NotificationMessage';
import { NotificationSendResult } from './NotificationSendResult';

/**
 * ISmsSender — contract for delivering a plain-text SMS notification.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Channel-specific sender interface. Used internally by
 *   ChannelRoutingNotificationSender when `message.channel === SMS`.
 *   Application services interact with INotificationSender, not this interface
 *   directly — the routing layer handles channel dispatch.
 *
 * ─── Content contract ─────────────────────────────────────────────────────────
 *
 *   Implementations MUST read `message.body` as the SMS text.
 *   `message.body` should be validated by the caller before send():
 *     - Non-empty string.
 *     - <= 2,000 bytes (KR carriers enforce LMS limits).
 *   Implementations MAY truncate silently or throw for oversized payloads.
 *
 * ─── Channel discriminant ─────────────────────────────────────────────────────
 *
 *   The `channel` readonly property allows ChannelRoutingNotificationSender to
 *   register and look up senders by channel without instanceof checks.
 *
 * ─── Phase 2 providers ────────────────────────────────────────────────────────
 *
 *   - NcpSmsSender    — NAVER Cloud Platform SMS API.
 *   - NhnSmsSender    — NHN Cloud SMS API.
 *   - TwilioSmsSender — international fallback.
 *
 * ─── Phase 1 implementation ───────────────────────────────────────────────────
 *
 *   StubSmsSender — always returns SENT, logs to console. No real API call.
 */
export interface ISmsSender {
  /** Discriminant for channel-based routing. Always NotificationChannel.SMS. */
  readonly channel: NotificationChannel.SMS;

  /**
   * Send a plain-text SMS to `message.recipient`.
   *
   * @param message  NotificationMessage with `channel === SMS` and `body` set.
   * @returns        NotificationSendResult (SENT or FAILED).
   * @throws         Infrastructure errors only (HTTP timeout, invalid credentials).
   */
  send(message: NotificationMessage): Promise<NotificationSendResult>;
}
