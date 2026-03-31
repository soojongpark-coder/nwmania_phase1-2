import { NotificationMessage } from '../model/NotificationMessage';

/**
 * INotificationLogRepository — append-only store for notification records.
 *
 * ─── Design ───────────────────────────────────────────────────────────────────
 *
 *   Notification messages are immutable delivery records. This repository is
 *   append-only: no `update()` or `delete()`. Every send attempt is preserved
 *   so operators can audit delivery history, investigate failures, and trigger
 *   re-sends where needed.
 *
 *   Retry attempts produce a NEW NotificationMessage (new `messageId`) rather
 *   than updating the existing record. This preserves the full attempt history.
 *
 * ─── Write path ───────────────────────────────────────────────────────────────
 *
 *   Application-layer event handlers (or the ChannelRoutingNotificationSender)
 *   call `save()` after each send attempt with the fully-populated record
 *   (status, sentAt / failureReason already set).
 *
 * ─── Read path ────────────────────────────────────────────────────────────────
 *
 *   Admin / ops tooling queries by messageId, correlationId, or recipient.
 *
 *   Phase 2 additions:
 *     - findByTriggeredBy(eventName) — find all notifications for an event type.
 *     - findByStatus(status)         — find all FAILED records for retry processing.
 *     - findByDateRange(from, to)    — time-windowed delivery analytics.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   InMemoryNotificationLogRepository — Phase 1, in-process store for tests.
 *   KnexNotificationLogRepository     — Phase 2, writes to `notification_log` table.
 */
export interface INotificationLogRepository {
  /**
   * Append a notification record to the log.
   * The message must have a non-empty `messageId`.
   *
   * @throws DatabaseException on infrastructure failure (Phase 2).
   */
  save(message: NotificationMessage): Promise<void>;

  /**
   * Retrieve a single notification record by its messageId.
   * Returns undefined when not found.
   */
  findById(messageId: string): Promise<NotificationMessage | undefined>;

  /**
   * Retrieve all notification records associated with a correlationId
   * (i.e. all notifications sent during a single HTTP request).
   *
   * Returns an empty array when none are found.
   * Results are ordered by `createdAt` ascending (oldest first).
   */
  findByCorrelationId(correlationId: string): Promise<NotificationMessage[]>;

  /**
   * Retrieve all notification records sent to a specific recipient
   * (phone number in E.164 format).
   *
   * Returns an empty array when none are found.
   * Results are ordered by `createdAt` ascending (oldest first).
   *
   * Phase 2: add pagination and date-range filtering for high-volume recipients.
   */
  findByRecipient(recipient: string): Promise<NotificationMessage[]>;
}
