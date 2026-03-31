/**
 * Feature flag identifiers.
 *
 * Add new flags here as features are built. Each flag maps 1:1 to an
 * environment variable with the prefix `FF_` (see .env.example).
 *
 * Convention: <DOMAIN>_<FEATURE>_ENABLED
 */
export enum FeatureFlag {
  TRADE_ESCROW_ENABLED = 'TRADE_ESCROW_ENABLED',
  WALLET_HOLD_ENABLED = 'WALLET_HOLD_ENABLED',
  PAYMENT_STRIPE_ENABLED = 'PAYMENT_STRIPE_ENABLED',
  RISK_AUTO_SUSPEND_ENABLED = 'RISK_AUTO_SUSPEND_ENABLED',
  NOTIFICATION_EMAIL_ENABLED = 'NOTIFICATION_EMAIL_ENABLED',
  NOTIFICATION_PUSH_ENABLED = 'NOTIFICATION_PUSH_ENABLED',
}

/**
 * Feature flag service interface.
 *
 * Implementations:
 *   - EnvFeatureFlagService  — reads from environment variables (Phase 1)
 *   - (future) RemoteFeatureFlagService — reads from a remote config service
 *
 * Usage in an application service:
 *
 *   if (!this._flags.isEnabled(FeatureFlag.TRADE_ESCROW_ENABLED)) {
 *     return Result.fail(new FeatureDisabledException('Trade escrow'));
 *   }
 */
export interface IFeatureFlagService {
  /**
   * Returns true if the flag is globally enabled.
   * Use this for simple on/off feature gates.
   */
  isEnabled(flag: FeatureFlag): boolean;

  /**
   * Returns true if the flag is enabled for a specific user.
   * Phase 1: delegates to `isEnabled` (no per-user targeting yet).
   * Future: supports percentage rollouts, allowlists, etc.
   */
  isEnabledForUser(flag: FeatureFlag, userId: string): boolean;
}
