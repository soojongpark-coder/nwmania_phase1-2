/**
 * ProductType — classifies what kind of product a Listing represents.
 *
 * Kept as a closed enum in Phase 2 to keep the domain model explicit.
 * New product categories require a conscious decision here, not a free-text
 * field that drifts into inconsistency across listings.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   GAME_ITEM      — tradeable in-game objects (weapons, armour, materials, etc.)
 *   GAME_ACCOUNT   — a seller's full game account, including characters and assets
 *   GAME_CURRENCY  — in-game gold, points, or any game-specific currency unit
 *   VOUCHER        — digital coupon or prepaid code redeemable inside a game
 *
 * ─── Impact ───────────────────────────────────────────────────────────────────
 *
 *   ProductType drives:
 *     - Risk rule evaluation (high-risk account trades get additional checks)
 *     - Buyer display and filtering
 *     - Potential fee tier selection (Phase 3)
 *
 *   ProductType does NOT drive:
 *     - Payment logic (Payment domain owns that)
 *     - Trade lifecycle (Trade domain owns that)
 *     - Wallet balance changes (Wallet domain owns that)
 */
export enum ProductType {
  /** Tradeable in-game objects. Most common listing type. */
  GAME_ITEM     = 'GAME_ITEM',

  /**
   * Full game accounts.
   * Typically higher value; may trigger stricter risk evaluation.
   */
  GAME_ACCOUNT  = 'GAME_ACCOUNT',

  /** In-game currency units (gold, gems, coins, etc.). */
  GAME_CURRENCY = 'GAME_CURRENCY',

  /** Digital vouchers or prepaid codes. */
  VOUCHER       = 'VOUCHER',
}
