import { NotificationChannel } from '../enums/NotificationChannel.enum';
import { NotificationStatus }  from '../enums/NotificationStatus.enum';

/**
 * NotificationMessage — the immutable record of a single notification attempt.
 *
 * ─── Design principles ────────────────────────────────────────────────────────
 *
 *   1. Immutable value record — never mutated after construction.
 *      Mirrors RiskDecision: produced by a service, persisted to a log
 *      repository, and never updated in place.
 *
 *   2. Channel-agnostic shape — one interface covers all delivery channels.
 *      Channel-specific fields (`body` for SMS, `templateId`/`templateParams`
 *      for Biztalk) are optional at the interface level. The relevant sender
 *      reads only the fields it needs; extras are ignored.
 *
 *   3. No coupling to Trade or Payment domain internals — `triggeredBy` is a
 *      plain string (e.g. 'TRADE_COMPLETED', 'PAYMENT_SUCCEEDED'). The
 *      Notification domain has no import of Trade or Payment types.
 *
 *   4. Append-only log — every attempt is recorded, including failures.
 *      Retry attempts produce a new NotificationMessage with a new `messageId`.
 *
 * ─── Content fields ───────────────────────────────────────────────────────────
 *
 *   SMS channel:
 *     - `body` is required. Free-form text up to 2,000 bytes (LMS).
 *     - `templateId` and `templateParams` are ignored.
 *
 *   Biztalk channel:
 *     - `templateId` and `templateParams` are required.
 *     - `body` MAY be supplied as a fallback SMS text if the KakaoTalk
 *       app is not installed on the recipient's device (carrier downgrade).
 *
 * ─── Outcome fields ───────────────────────────────────────────────────────────
 *
 *   Populated by the sender after the delivery attempt:
 *     - `status`            — SENT or FAILED.
 *     - `sentAt`            — wall-clock time of provider acceptance (SENT only).
 *     - `failureReason`     — provider error message or SDK exception (FAILED only).
 *     - `providerMessageId` — opaque provider reference for enquiry / reconciliation.
 *
 * ─── Phase 2 additions ────────────────────────────────────────────────────────
 *
 *   - `retryCount?: number`       — number of send attempts so far.
 *   - `scheduledAt?: Date`        — for deferred / rate-limited sending.
 *   - `deliveredAt?: Date`        — webhook-confirmed delivery time.
 *   - `recipientLocale?: string`  — for multilingual template selection.
 */
export interface NotificationMessage {
  // ── Identity ──────────────────────────────────────────────────────────────

  /** UUID. Stable identifier for log querying and deduplication. */
  readonly messageId: string;

  /** Delivery channel used for this message. */
  readonly channel: NotificationChannel;

  // ── Addressing ────────────────────────────────────────────────────────────

  /**
   * Recipient's phone number in E.164 format (e.g. '+821012345678').
   * Both SMS and Biztalk require a phone number as the delivery address.
   */
  readonly recipient: string;

  // ── Origin ────────────────────────────────────────────────────────────────

  /**
   * The domain event or application event that caused this notification to be
   * sent (e.g. 'TRADE_COMPLETED', 'PAYMENT_SUCCEEDED', 'TRADE_CANCELLED').
   *
   * Plain string — no import of Trade or Payment types. The event handler that
   * constructs NotificationMessage supplies this value from its own context.
   */
  readonly triggeredBy: string;

  /**
   * Request-scoped tracing ID. Links this notification to the originating
   * HTTP request log, risk decision, and domain events from the same request.
   */
  readonly correlationId: string;

  /** Wall-clock time when this NotificationMessage was constructed. */
  readonly createdAt: Date;

  // ── Content (channel-specific) ────────────────────────────────────────────

  /**
   * Free-form message body.
   *
   * Required for SMS. Optional for Biztalk (used as fallback SMS body when
   * the recipient does not have KakaoTalk installed — carrier downgrade).
   */
  readonly body?: string;

  /**
   * Biztalk (Alimtalk) pre-approved template ID.
   * Required for Biztalk channel. Ignored for SMS.
   */
  readonly templateId?: string;

  /**
   * Key-value pairs that fill the template slots in the Biztalk template.
   * Required when `templateId` is set. Ignored for SMS.
   *
   * @example { orderId: 'TRD-001', buyerName: '홍길동', amount: '50,000원' }
   */
  readonly templateParams?: Record<string, string>;

  // ── Outcome ───────────────────────────────────────────────────────────────

  /**
   * Delivery outcome. Set to SENT or FAILED after the send attempt.
   */
  readonly status: NotificationStatus;

  /**
   * Wall-clock time when the provider accepted the message.
   * Present only when `status === SENT`.
   */
  readonly sentAt?: Date;

  /**
   * Human-readable reason for delivery failure.
   * Present only when `status === FAILED`.
   */
  readonly failureReason?: string;

  /**
   * Opaque identifier assigned by the provider for this message.
   * Used for enquiry, delivery status polling, and reconciliation (Phase 2).
   * Present only when `status === SENT`.
   */
  readonly providerMessageId?: string;
}
