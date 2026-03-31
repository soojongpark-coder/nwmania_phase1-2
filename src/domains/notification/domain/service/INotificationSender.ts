import { NotificationMessage }    from '../model/NotificationMessage';
import { NotificationSendResult } from './NotificationSendResult';

/**
 * INotificationSender — channel-agnostic contract for delivering a notification.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   The primary interface used by application-layer event handlers and use cases.
 *   Callers do not need to know which delivery channel (SMS, Biztalk, etc.) is
 *   used — they build a NotificationMessage with the desired channel and call
 *   `send()`. The implementation routes internally.
 *
 * ─── Contract ─────────────────────────────────────────────────────────────────
 *
 *   - `send()` MUST return a NotificationSendResult for every call.
 *   - MUST NOT throw for SENT / FAILED outcomes — those are expected results.
 *   - Infrastructure errors (provider unreachable, credentials invalid) MAY
 *     throw. The caller treats them as HTTP 500 or queues a retry (Phase 2).
 *   - Implementations are NOT responsible for persisting the log record.
 *     The caller (event handler or application service) saves the result to
 *     INotificationLogRepository after receiving the NotificationSendResult.
 *
 * ─── Caller usage ─────────────────────────────────────────────────────────────
 *
 *   @example
 *   const result = await this._notificationSender.send({
 *     messageId:    randomUUID(),
 *     channel:      NotificationChannel.BIZTALK,
 *     recipient:    '+821012345678',
 *     triggeredBy:  'TRADE_COMPLETED',
 *     correlationId,
 *     createdAt:    new Date(),
 *     templateId:   'trade-complete-buyer',
 *     templateParams: { tradeId: 'TRD-001', sellerName: '판매자A' },
 *     status:       NotificationStatus.SENT,  // will be overwritten by result
 *   });
 *
 *   if (result.status === 'FAILED') {
 *     // log, alert, or enqueue for retry
 *   }
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   ChannelRoutingNotificationSender — Phase 1 & 2. Routes by channel to the
 *     registered ISmsSender or IBiztalkSender. Throws SenderNotRegisteredException
 *     when no sender is registered for the message's channel.
 *
 *   Phase 2 alternatives:
 *     - PrioritisedNotificationSender — tries channels in priority order,
 *       falls back to SMS if Biztalk fails.
 *     - BatchNotificationSender       — accumulates messages and flushes in bulk.
 */
export interface INotificationSender {
  /**
   * Deliver a notification via the channel specified in `message.channel`.
   *
   * @param message  The fully constructed notification, including channel,
   *                 recipient, content fields, and metadata.
   * @returns        NotificationSendResult (SENT or FAILED).
   * @throws         Infrastructure errors only (provider down, invalid key).
   *                 Never throws for SENT / FAILED outcomes.
   */
  send(message: NotificationMessage): Promise<NotificationSendResult>;
}
