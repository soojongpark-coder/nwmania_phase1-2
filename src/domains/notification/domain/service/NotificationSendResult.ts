/**
 * NotificationSendResult — the outcome of a single send attempt returned by
 * ISmsSender, IBiztalkSender, and INotificationSender.
 *
 * ─── Outcome semantics ────────────────────────────────────────────────────────
 *
 *   SENT   — the provider accepted the message for delivery. Does not guarantee
 *            the recipient's device received or read it. Includes the wall-clock
 *            acceptance time and an optional provider-assigned message ID.
 *
 *   FAILED — the provider rejected the message, the network was unreachable,
 *            or a non-retryable error occurred. The `reason` field carries the
 *            human-readable cause for logging and alerting.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 *   Callers (e.g. an event handler or application service) receive this result
 *   and use it to construct the final NotificationMessage (with status populated)
 *   before persisting to INotificationLogRepository:
 *
 *   @example
 *   const result = await sender.send(message);
 *   const logged: NotificationMessage = {
 *     ...message,
 *     status:            result.status === 'SENT' ? NotificationStatus.SENT : NotificationStatus.FAILED,
 *     sentAt:            result.status === 'SENT' ? result.sentAt            : undefined,
 *     failureReason:     result.status === 'FAILED' ? result.reason          : undefined,
 *     providerMessageId: result.status === 'SENT' ? result.providerMessageId : undefined,
 *   };
 *   await logRepo.save(logged);
 *
 * ─── Phase 2 additions ────────────────────────────────────────────────────────
 *
 *   PENDING — sent to provider; awaiting async webhook confirmation.
 *             Add when Biztalk or SMS providers require async acknowledgement.
 */
export type NotificationSendResult =
  | {
      readonly status:             'SENT';
      readonly sentAt:              Date;
      /** Opaque provider reference for enquiry and reconciliation. */
      readonly providerMessageId?: string;
    }
  | {
      readonly status: 'FAILED';
      /** Human-readable reason for the failure. Logged but not surfaced to end users. */
      readonly reason: string;
    };
