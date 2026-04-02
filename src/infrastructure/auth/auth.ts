import { betterAuth } from 'better-auth';
import { UserRole }   from './UserRole.enum';
import { env }        from '../config/env';

/**
 * Better Auth server instance.
 *
 * ─── What Better Auth handles ─────────────────────────────────────────────────
 *
 *   - User signup (email/password)
 *   - User login (email/password, OAuth in Phase 4)
 *   - Session management (cookie-based, DB-backed)
 *   - Password reset flow
 *   - Email verification flow
 *
 * ─── What Better Auth does NOT handle ─────────────────────────────────────────
 *
 *   - Business authorization (can this user cancel this trade?)
 *   - Role-based route protection (handled by our roleGuard middleware)
 *   - Domain-specific permissions (handled in application layer)
 *
 * ─── Database ─────────────────────────────────────────────────────────────────
 *
 *   Better Auth creates its own tables (user, session, account, verification).
 *   These are separate from domain tables (trades, wallets, etc.).
 *   Run `npx @better-auth/cli migrate` to create/update auth tables.
 *
 * ─── Configuration ───────────────────────────────────────────────────────────
 *
 *   BETTER_AUTH_SECRET  — signing secret for sessions (min 32 chars)
 *   BETTER_AUTH_URL     — base URL of the backend (e.g. http://localhost:3000)
 *   BETTER_AUTH_DB_URL  — PostgreSQL connection string for auth tables
 */
export const auth = betterAuth({
  /**
   * Secret for signing session tokens.
   * Falls back to a dev-only default — NEVER use this in production.
   */
  secret: env.BETTER_AUTH_SECRET,

  /**
   * Base URL of the backend server.
   * Better Auth uses this for redirect URLs, email links, etc.
   */
  baseURL: env.BETTER_AUTH_URL,

  /**
   * Database connection.
   * Better Auth uses its own tables (user, session, account, verification).
   * When no DB URL is set, Better Auth falls back to in-memory (dev only).
   */
  database: env.BETTER_AUTH_DB_URL
    ? { url: env.BETTER_AUTH_DB_URL, type: 'postgres' as const }
    : undefined,

  /**
   * Email + password authentication enabled by default.
   */
  emailAndPassword: {
    enabled: true,
  },

  /**
   * Session configuration.
   */
  session: {
    expiresIn: 60 * 60 * 24 * 7,   // 7 days
    updateAge: 60 * 60 * 24,        // refresh daily
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,               // 5-minute cookie cache
    },
  },

  /**
   * User creation hook — assign default role.
   */
  user: {
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: UserRole.CUSTOMER,
        input: false,  // cannot be set via signup — admin assigns roles
      },
    },
  },
});

/** Export the auth type for client-side type inference. */
export type Auth = typeof auth;
