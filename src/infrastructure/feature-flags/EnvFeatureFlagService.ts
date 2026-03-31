import { IFeatureFlagService, FeatureFlag } from './IFeatureFlagService';
import { IAppConfig } from '../config/AppConfig';
import { logger } from '../logging/Logger';

/**
 * Environment-backed feature flag implementation.
 *
 * Reads flag state from `appConfig.featureFlags` which is populated from
 * environment variables at startup. Flag values are static for the lifetime
 * of the process — a restart is required to apply changes.
 *
 * Phase 2+ can replace this with a remote config service (LaunchDarkly,
 * ConfigCat, etc.) by implementing IFeatureFlagService and swapping the
 * binding in the DI container without touching any call sites.
 */
export class EnvFeatureFlagService implements IFeatureFlagService {
  /** Maps FeatureFlag enum values to appConfig keys. */
  private readonly _flagMap: Record<FeatureFlag, boolean>;

  constructor(config: IAppConfig) {
    this._flagMap = {
      [FeatureFlag.TRADE_ESCROW_ENABLED]: config.featureFlags.tradeEscrowEnabled,
      [FeatureFlag.WALLET_HOLD_ENABLED]: config.featureFlags.walletHoldEnabled,
      [FeatureFlag.PAYMENT_STRIPE_ENABLED]: config.featureFlags.paymentStripeEnabled,
      [FeatureFlag.RISK_AUTO_SUSPEND_ENABLED]: config.featureFlags.riskAutoSuspendEnabled,
      [FeatureFlag.NOTIFICATION_EMAIL_ENABLED]: config.featureFlags.notificationEmailEnabled,
      [FeatureFlag.NOTIFICATION_PUSH_ENABLED]: config.featureFlags.notificationPushEnabled,
    };

    logger
      .child({ service: 'EnvFeatureFlagService' })
      .info('Feature flags loaded', { flags: this._flagMap });
  }

  isEnabled(flag: FeatureFlag): boolean {
    return this._flagMap[flag] ?? false;
  }

  /**
   * Phase 1: no per-user targeting — delegates to the global flag state.
   * The `userId` parameter is accepted now so call sites don't need changing
   * when per-user targeting is introduced.
   */
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  isEnabledForUser(flag: FeatureFlag, _userId: string): boolean {
    return this.isEnabled(flag);
  }
}
