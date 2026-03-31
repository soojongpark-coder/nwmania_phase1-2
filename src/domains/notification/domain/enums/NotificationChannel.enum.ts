/**
 * NotificationChannel — the transport used to deliver a notification.
 *
 * ─── Phase 1 ──────────────────────────────────────────────────────────────────
 *
 *   SMS     — plain text message via NAVER Cloud SMS / NHN Cloud.
 *   BIZTALK — KakaoTalk Alimtalk (template-based, high open-rate).
 *
 * ─── Phase 2 (future) ─────────────────────────────────────────────────────────
 *
 *   PUSH    — mobile push notification (FCM / APNs).
 *   EMAIL   — transactional email.
 *   IN_APP  — real-time in-app alert via WebSocket / SSE.
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store the string value (e.g. 'SMS') in the database.
 *   Do not store ordinals — the enum order may change.
 */
export enum NotificationChannel {
  /**
   * Plain-text SMS message.
   * Content is supplied via the `body` field of NotificationMessage.
   * Suitable for one-off, time-sensitive alerts where template approval
   * from Kakao is not yet in place.
   */
  SMS = 'SMS',

  /**
   * KakaoTalk Alimtalk (branded business message).
   * Content is driven by a pre-approved `templateId` + `templateParams`.
   * Higher open-rate than SMS; preferred for transactional notifications.
   */
  BIZTALK = 'BIZTALK',
}
