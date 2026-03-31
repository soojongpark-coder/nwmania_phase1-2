/**
 * INotificationRecipientResolver — maps a platform user ID to a notification
 * delivery address (phone number in E.164 format).
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   Notification handlers know the userId of the party to notify (from the
 *   event payload), but they need a phone number to call ISmsSender or
 *   IBiztalkSender. This interface decouples the notification handler from the
 *   user/profile domain — the handler does not import User or Profile models.
 *
 * ─── Caller contract ──────────────────────────────────────────────────────────
 *
 *   - `resolve()` always returns a non-empty string.
 *   - The return value is used directly as `NotificationMessage.recipient`.
 *   - If the user has no registered phone number (Phase 2: unverified account),
 *     implementations MAY throw or return a sentinel value. Define policy when
 *     this case is possible.
 *
 * ─── Implementations ──────────────────────────────────────────────────────────
 *
 *   StubNotificationRecipientResolver — Phase 1. Returns the userId as-is.
 *     Stubs senders (StubSmsSender, StubBiztalkSender) do not parse or dial
 *     the recipient, so any non-empty string is valid.
 *
 *   Phase 2 implementations:
 *     - UserProfileRecipientResolver  — queries the User/Profile service or
 *                                       DB table for the verified phone number.
 *     - CachedRecipientResolver       — wraps another resolver with a TTL cache.
 *
 * ─── Phone number format ──────────────────────────────────────────────────────
 *
 *   Implementations SHOULD return E.164 format (e.g. '+821012345678').
 *   The SMS and Biztalk providers both require E.164 for real delivery.
 *   Phase 1 stubs accept any string.
 */
export interface INotificationRecipientResolver {
  /**
   * Resolve a userId to a phone number suitable for notification delivery.
   *
   * @param userId  The platform user identifier.
   * @returns       Phone number string. E.164 format in Phase 2.
   * @throws        When the user cannot be found or has no contact on record.
   */
  resolve(userId: string): Promise<string>;
}
