import { z } from 'zod';
import dotenv from 'dotenv';

// Load .env file before schema validation.
// In production, environment variables are expected to be injected by the host.
dotenv.config();

/**
 * Environment variable schema.
 *
 * Add new variables here as domains require them.
 * The Zod schema enforces types and provides clear error messages when
 * required variables are missing or malformed at startup.
 *
 * The app will EXIT at startup if any required variable is invalid.
 */
const envSchema = z.object({
  // ─── Application ────────────────────────────────────────────────────────────
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  APP_NAME: z.string().default('itemmania-backend'),
  APP_PORT: z.coerce.number().int().positive().default(3000),
  APP_VERSION: z.string().default('0.1.0'),

  // ─── Logging ────────────────────────────────────────────────────────────────
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  LOG_PRETTY: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),

  // ─── Database — Trade ───────────────────────────────────────────────────────
  DB_TRADE_HOST: z.string().default('localhost'),
  DB_TRADE_PORT: z.coerce.number().int().positive().default(5432),
  DB_TRADE_NAME: z.string().default('itemmania'),
  DB_TRADE_SCHEMA: z.string().default('trade'),
  DB_TRADE_USER: z.string().default('trade_user'),
  DB_TRADE_PASSWORD: z.string().default(''),
  DB_TRADE_SSL: z.string().transform((v) => v === 'true').default('false'),
  DB_TRADE_POOL_MIN: z.coerce.number().int().min(0).default(2),
  DB_TRADE_POOL_MAX: z.coerce.number().int().min(1).default(10),

  // ─── Database — Wallet ──────────────────────────────────────────────────────
  DB_WALLET_HOST: z.string().default('localhost'),
  DB_WALLET_PORT: z.coerce.number().int().positive().default(5432),
  DB_WALLET_NAME: z.string().default('itemmania'),
  DB_WALLET_SCHEMA: z.string().default('wallet'),
  DB_WALLET_USER: z.string().default('wallet_user'),
  DB_WALLET_PASSWORD: z.string().default(''),
  DB_WALLET_SSL: z.string().transform((v) => v === 'true').default('false'),
  DB_WALLET_POOL_MIN: z.coerce.number().int().min(0).default(2),
  DB_WALLET_POOL_MAX: z.coerce.number().int().min(1).default(10),

  // ─── Database — Payment ─────────────────────────────────────────────────────
  DB_PAYMENT_HOST: z.string().default('localhost'),
  DB_PAYMENT_PORT: z.coerce.number().int().positive().default(5432),
  DB_PAYMENT_NAME: z.string().default('itemmania'),
  DB_PAYMENT_SCHEMA: z.string().default('payment'),
  DB_PAYMENT_USER: z.string().default('payment_user'),
  DB_PAYMENT_PASSWORD: z.string().default(''),
  DB_PAYMENT_SSL: z.string().transform((v) => v === 'true').default('false'),
  DB_PAYMENT_POOL_MIN: z.coerce.number().int().min(0).default(2),
  DB_PAYMENT_POOL_MAX: z.coerce.number().int().min(1).default(10),

  // ─── Feature Flags ──────────────────────────────────────────────────────────
  FF_TRADE_ESCROW_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  FF_WALLET_HOLD_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  FF_PAYMENT_STRIPE_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  FF_RISK_AUTO_SUSPEND_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  FF_NOTIFICATION_EMAIL_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  FF_NOTIFICATION_PUSH_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),

  // ─── Better Auth ──────────────────────────────────────────────────────────
  BETTER_AUTH_SECRET: z
    .string()
    .default('dev-only-secret-change-in-production-min-32-chars'),
  BETTER_AUTH_URL: z
    .string()
    .default('http://localhost:3000'),
  BETTER_AUTH_DB_URL: z
    .string()
    .optional(),
});

type Env = z.infer<typeof envSchema>;

function parseEnv(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    const formatted = result.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // Startup failure — log to stderr directly (logger may not be ready yet).
    console.error(
      `[CONFIG] Environment validation failed:\n${formatted}\n` +
        'Ensure all required variables are set. See .env.example for reference.',
    );
    process.exit(1);
  }

  return result.data;
}

/** Validated, typed environment configuration. Singleton — parsed once on load. */
export const env: Readonly<Env> = parseEnv();
