import { env } from './env';
import { IDatabaseConfig, DEFAULT_POOL_CONFIG } from '../database/config/DatabaseConfig';

/**
 * Typed application configuration object.
 *
 * Prefer importing `appConfig` over importing `env` directly in application
 * and domain code. This keeps configuration access structured and allows
 * sections to be injected or mocked in tests.
 *
 * ─── Sections ─────────────────────────────────────────────────────────────────
 *
 *   app          — process identity and runtime environment
 *   logging      — log level and format
 *   database     — one IDomainDbConfig per bounded context
 *   featureFlags — boolean feature gates
 */
export interface IAppConfig {
  app: {
    name: string;
    port: number;
    version: string;
    env: 'development' | 'test' | 'production';
    isDevelopment: boolean;
    isProduction: boolean;
    isTest: boolean;
  };
  logging: {
    level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
    pretty: boolean;
  };
  database: IDatabaseConfig;
  featureFlags: {
    tradeEscrowEnabled: boolean;
    walletHoldEnabled: boolean;
    paymentStripeEnabled: boolean;
    riskAutoSuspendEnabled: boolean;
    notificationEmailEnabled: boolean;
    notificationPushEnabled: boolean;
  };
}

export const appConfig: Readonly<IAppConfig> = {
  app: {
    name: env.APP_NAME,
    port: env.APP_PORT,
    version: env.APP_VERSION,
    env: env.NODE_ENV,
    isDevelopment: env.NODE_ENV === 'development',
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
  },

  logging: {
    level: env.LOG_LEVEL,
    pretty: env.LOG_PRETTY,
  },

  database: {
    trade: {
      domain: 'trade',
      host: env.DB_TRADE_HOST,
      port: env.DB_TRADE_PORT,
      database: env.DB_TRADE_NAME,
      schema: env.DB_TRADE_SCHEMA,
      user: env.DB_TRADE_USER,
      password: env.DB_TRADE_PASSWORD,
      ssl: env.DB_TRADE_SSL,
      pool: {
        ...DEFAULT_POOL_CONFIG,
        min: env.DB_TRADE_POOL_MIN,
        max: env.DB_TRADE_POOL_MAX,
      },
    },
    wallet: {
      domain: 'wallet',
      host: env.DB_WALLET_HOST,
      port: env.DB_WALLET_PORT,
      database: env.DB_WALLET_NAME,
      schema: env.DB_WALLET_SCHEMA,
      user: env.DB_WALLET_USER,
      password: env.DB_WALLET_PASSWORD,
      ssl: env.DB_WALLET_SSL,
      pool: {
        ...DEFAULT_POOL_CONFIG,
        min: env.DB_WALLET_POOL_MIN,
        max: env.DB_WALLET_POOL_MAX,
      },
    },
    payment: {
      domain: 'payment',
      host: env.DB_PAYMENT_HOST,
      port: env.DB_PAYMENT_PORT,
      database: env.DB_PAYMENT_NAME,
      schema: env.DB_PAYMENT_SCHEMA,
      user: env.DB_PAYMENT_USER,
      password: env.DB_PAYMENT_PASSWORD,
      ssl: env.DB_PAYMENT_SSL,
      pool: {
        ...DEFAULT_POOL_CONFIG,
        min: env.DB_PAYMENT_POOL_MIN,
        max: env.DB_PAYMENT_POOL_MAX,
      },
    },
  },

  featureFlags: {
    tradeEscrowEnabled: env.FF_TRADE_ESCROW_ENABLED,
    walletHoldEnabled: env.FF_WALLET_HOLD_ENABLED,
    paymentStripeEnabled: env.FF_PAYMENT_STRIPE_ENABLED,
    riskAutoSuspendEnabled: env.FF_RISK_AUTO_SUSPEND_ENABLED,
    notificationEmailEnabled: env.FF_NOTIFICATION_EMAIL_ENABLED,
    notificationPushEnabled: env.FF_NOTIFICATION_PUSH_ENABLED,
  },
};
