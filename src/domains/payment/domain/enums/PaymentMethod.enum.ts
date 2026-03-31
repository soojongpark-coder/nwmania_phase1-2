/**
 * PaymentMethod — the channel(s) used to settle a PaymentRequest.
 *
 * ─── State at each level ──────────────────────────────────────────────────────
 *
 *   PaymentRequest.paymentMethod  — overall method chosen by the buyer.
 *   PaymentTransaction.channel    — the specific channel for one charge attempt.
 *                                   Always MILEAGE or EXTERNAL_PG; never the
 *                                   combined MILEAGE_AND_PG (that is a request-
 *                                   level concept only).
 *
 * ─── Phase 1 support ──────────────────────────────────────────────────────────
 *
 *   MILEAGE     — fully supported: deduct from the buyer's mileage wallet.
 *   EXTERNAL_PG — stub/placeholder: the charge flow is modelled but no real
 *                 gateway is integrated yet. Webhook handling is planned for
 *                 Phase 2 (Toss Payments / KakaoPay).
 *
 * ─── Phase 2 (future) ─────────────────────────────────────────────────────────
 *
 *   MILEAGE_AND_PG — split payment: one transaction charges the mileage wallet
 *                    and a second charges the external PG. The PaymentRequest
 *                    moves to SUCCEEDED only after both transactions succeed.
 *                    This enum value is defined now so it appears in DB schemas
 *                    and switch/exhaustiveness checks from day one; do NOT use
 *                    it in Phase 1 application code (a DomainInvariantException
 *                    guards against it at the transaction level).
 *
 * ─── Persistence note ─────────────────────────────────────────────────────────
 *
 *   Store the string value (e.g. 'MILEAGE') in the database — not an ordinal.
 *   This makes the column human-readable and stable across future reordering.
 */
export enum PaymentMethod {
  /**
   * Buyer pays entirely from their mileage wallet balance.
   * Deducted via the Wallet domain's reservation → settle flow.
   * No external payment gateway involved.
   */
  MILEAGE = 'MILEAGE',

  /**
   * Buyer pays via an external payment gateway (Toss, KakaoPay, etc.).
   * In Phase 1 this is a stub — the flow is modelled but no real gateway call
   * is made. Phase 2 will wire in the actual PG SDK and webhook handler.
   */
  EXTERNAL_PG = 'EXTERNAL_PG',

  /**
   * Split payment: a portion is charged from the mileage wallet and the
   * remainder via the external PG.
   *
   * Phase 2 only — do NOT instantiate PaymentTransaction with this channel.
   */
  MILEAGE_AND_PG = 'MILEAGE_AND_PG',
}

/**
 * Payment methods that are valid as the channel for a single PaymentTransaction.
 *
 * MILEAGE_AND_PG is a request-level method; individual transactions must
 * use one of the atomic channels here.
 */
export const ATOMIC_PAYMENT_CHANNELS = new Set<PaymentMethod>([
  PaymentMethod.MILEAGE,
  PaymentMethod.EXTERNAL_PG,
]);
