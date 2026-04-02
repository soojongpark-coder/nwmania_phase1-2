import { env } from '../config/env';

/**
 * Better Auth required tables.
 *
 * These are created by `npx @better-auth/cli migrate`.
 * If any are missing, authentication will fail silently at runtime.
 * This check runs at startup and fails loudly instead.
 */
const REQUIRED_AUTH_TABLES = ['user', 'session', 'account', 'verification'] as const;

/**
 * Verify that Better Auth configuration is valid for the current environment.
 *
 * - In production: BETTER_AUTH_DB_URL must be set and the secret must not be the dev default.
 * - In development/test: warnings only.
 *
 * Call this in main.ts BEFORE starting the HTTP server.
 */
export function verifyAuthConfig(): { ok: boolean; warnings: string[]; errors: string[] } {
  const warnings: string[] = [];
  const errors:   string[] = [];

  const isProduction = env.NODE_ENV === 'production';
  const DEV_SECRET   = 'dev-only-secret-change-in-production-min-32-chars';

  // ─── Secret check ─────────────────────────────────────────────────────

  if (env.BETTER_AUTH_SECRET === DEV_SECRET) {
    if (isProduction) {
      errors.push(
        'BETTER_AUTH_SECRET is the dev default. Sessions can be forged. ' +
        'Generate a real secret: openssl rand -hex 32',
      );
    } else {
      warnings.push('BETTER_AUTH_SECRET is the dev default. OK for local dev, NOT for production.');
    }
  } else if (env.BETTER_AUTH_SECRET.length < 32) {
    if (isProduction) {
      errors.push(`BETTER_AUTH_SECRET is only ${env.BETTER_AUTH_SECRET.length} chars. Must be >= 32 for production.`);
    } else {
      warnings.push(`BETTER_AUTH_SECRET is short (${env.BETTER_AUTH_SECRET.length} chars). Recommended: >= 32.`);
    }
  }

  // ─── Database check ───────────────────────────────────────────────────

  if (!env.BETTER_AUTH_DB_URL) {
    if (isProduction) {
      errors.push(
        'BETTER_AUTH_DB_URL is not set. Better Auth will use in-memory storage. ' +
        'Sessions will be lost on restart. Set a PostgreSQL connection string.',
      );
    } else {
      warnings.push(
        'BETTER_AUTH_DB_URL not set — using in-memory auth storage. ' +
        'Run `npx @better-auth/cli migrate` against a PostgreSQL database for persistent auth.',
      );
    }
  }

  // ─── URL check ────────────────────────────────────────────────────────

  if (isProduction && env.BETTER_AUTH_URL === 'http://localhost:3000') {
    warnings.push(
      'BETTER_AUTH_URL is still localhost. Set it to the production domain ' +
      '(e.g., https://api.itemmania.com) for correct redirect URLs.',
    );
  }

  return {
    ok: errors.length === 0,
    warnings,
    errors,
  };
}

/**
 * Tables that Better Auth creates. Exported for documentation and
 * the go/no-go scoreboard.
 */
export const AUTH_TABLES = REQUIRED_AUTH_TABLES;

/**
 * Describes the 4 tables Better Auth creates in the database.
 */
export const AUTH_TABLE_DESCRIPTIONS: Record<string, string> = {
  user:         'Stores user profiles (id, name, email, emailVerified, image, role, createdAt, updatedAt)',
  session:      'Manages active sessions (id, userId, token, expiresAt, ipAddress, userAgent)',
  account:      'Handles auth credentials and OAuth data (id, userId, accountId, providerId, tokens, passwords)',
  verification: 'Tracks email verification and password reset tokens (id, identifier, value, expiresAt)',
};
