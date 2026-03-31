/**
 * NotificationStatus — the delivery outcome of a single NotificationMessage.
 *
 * ─── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *   SENT   — the provider accepted the message. Does NOT guarantee the
 *            recipient's device received or read it. This is the final
 *            status for Phase 1 synchronous senders.
 *
 *   FAILED — the provider rejected the message, or the sender threw a
 *            non-retryable error. The `failureReason` field on
 *            NotificationMessage carries the human-readable cause.
 *
 * ─── Phase 2 additions ────────────────────────────────────────────────────────
 *
 *   PENDING  — sent to provider; awaiting async delivery confirmation (webhook).
 *   RETRYING — transient failure; scheduled for retry.
 *   EXPIRED  — delivery window passed before confirmation arrived.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store the string value (e.g. 'SENT') in the database.
 */
export enum NotificationStatus {
  SENT   = 'SENT',
  FAILED = 'FAILED',
}
