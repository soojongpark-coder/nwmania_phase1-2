/**
 * MigrationMatchedDimension — which dimensional signal caused the new flow to
 * be enabled.
 *
 * Only present on `MigrationFlagDecision` when `enabled` is `true`.
 * Used in structured logs and analytics to understand which dimension is
 * driving migration traffic.
 *
 * ─── Values ───────────────────────────────────────────────────────────────────
 *
 *   GLOBAL       — `globallyEnabled: true` was set; no dimensional matching ran.
 *   GAME_CODE    — context.gameCode was in `enabledGameCodes`.
 *   SELLER_ID    — context.sellerId was in `enabledSellerIds`.
 *   PRODUCT_TYPE — context.productType was in `enabledProductTypes`.
 *   ENVIRONMENT  — context.environment was in `enabledEnvironments`.
 */
export type MigrationMatchedDimension =
  | 'GLOBAL'
  | 'GAME_CODE'
  | 'SELLER_ID'
  | 'PRODUCT_TYPE'
  | 'ENVIRONMENT';

/**
 * MigrationFlagDecision — the output of `IMigrationFeatureFlagService.isNewFlowEnabled()`.
 *
 * ─── Fields ───────────────────────────────────────────────────────────────────
 *
 *   enabled          — `true` if the request is eligible for the new platform
 *                      flow; `false` otherwise.
 *
 *   reason           — Human-readable explanation for the decision. Always
 *                      present, never empty. Suitable for structured logging.
 *
 *   matchedDimension — Which dimension triggered the `enabled: true` decision.
 *                      Absent when `enabled` is `false`.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * const { enabled, reason, matchedDimension } =
 *   migrationFlagService.isNewFlowEnabled(ctx);
 *
 * logger.info({ enabled, reason, matchedDimension }, 'Migration flag decision');
 *
 * if (enabled) {
 *   return newPlatformHandler.handle(request);
 * }
 * return legacyHandler.handle(request);
 */
export interface MigrationFlagDecision {
  /**
   * Whether the request is eligible for the new platform flow.
   *
   * `true`  — route to new platform.
   * `false` — keep on legacy platform.
   */
  readonly enabled: boolean;

  /**
   * Human-readable explanation for structured logging and debugging.
   * Never empty. Includes the matched dimension and value when `enabled`.
   */
  readonly reason: string;

  /**
   * The dimension that caused `enabled: true`. Absent when `enabled: false`.
   *
   * For `matchMode: 'ANY'`: the first dimension that matched.
   * For `matchMode: 'ALL'`: the first configured dimension (all matched).
   * For global override: 'GLOBAL'.
   */
  readonly matchedDimension?: MigrationMatchedDimension;
}
