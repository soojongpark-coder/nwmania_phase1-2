import { INotificationLogRepository } from '../../domain/repository/INotificationLogRepository';
import { NotificationMessage }         from '../../domain/model/NotificationMessage';

/**
 * InMemoryNotificationLogRepository — append-only in-memory store for
 * notification records.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Phase 1 implementation for:
 *     - Local development (no DB required).
 *     - Unit and integration tests (each test creates its own instance so
 *       state never leaks between test cases).
 *
 *   NOT a production implementation.
 *
 * ─── Storage model ────────────────────────────────────────────────────────────
 *
 *   Primary store   : Map<messageId, NotificationMessage>
 *   Secondary index : Map<correlationId, messageId[]>  — for findByCorrelationId()
 *   Secondary index : Map<recipient,    messageId[]>  — for findByRecipient()
 *
 *   Insertion order is preserved in both secondary indexes. Results returned
 *   by find methods reflect insertion order, matching `createdAt` ascending
 *   for single-threaded tests.
 *
 * ─── Test helpers ─────────────────────────────────────────────────────────────
 *
 *   `size`  — total number of records stored; useful in assertions.
 *   `all`   — all records in insertion order; useful for inspecting content.
 */
export class InMemoryNotificationLogRepository implements INotificationLogRepository {
  /** Primary store: messageId → NotificationMessage. */
  private readonly _store = new Map<string, NotificationMessage>();

  /** Secondary index: correlationId → messageId[]. */
  private readonly _byCorrelationId = new Map<string, string[]>();

  /** Secondary index: recipient → messageId[]. */
  private readonly _byRecipient = new Map<string, string[]>();

  async save(message: NotificationMessage): Promise<void> {
    this._store.set(message.messageId, message);

    // Index by correlationId
    const byCorr = this._byCorrelationId.get(message.correlationId) ?? [];
    byCorr.push(message.messageId);
    this._byCorrelationId.set(message.correlationId, byCorr);

    // Index by recipient
    const byRecip = this._byRecipient.get(message.recipient) ?? [];
    byRecip.push(message.messageId);
    this._byRecipient.set(message.recipient, byRecip);
  }

  async findById(messageId: string): Promise<NotificationMessage | undefined> {
    return this._store.get(messageId);
  }

  async findByCorrelationId(correlationId: string): Promise<NotificationMessage[]> {
    const ids = this._byCorrelationId.get(correlationId) ?? [];
    return ids
      .map((id) => this._store.get(id))
      .filter((m): m is NotificationMessage => m !== undefined);
  }

  async findByRecipient(recipient: string): Promise<NotificationMessage[]> {
    const ids = this._byRecipient.get(recipient) ?? [];
    return ids
      .map((id) => this._store.get(id))
      .filter((m): m is NotificationMessage => m !== undefined);
  }

  /** Total number of records stored. Useful in tests. */
  get size(): number {
    return this._store.size;
  }

  /** All stored records in insertion order. Useful in tests. */
  get all(): NotificationMessage[] {
    return Array.from(this._store.values());
  }
}
