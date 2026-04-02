# Better Auth Migration Runbook

## What this covers

Better Auth requires 4 database tables to function. This runbook explains how to create them in local, staging, and production environments, and how to verify the migration succeeded.

---

## Required tables

| Table | Purpose |
|-------|---------|
| `user` | User profiles: id, name, email, emailVerified, image, role, createdAt, updatedAt |
| `session` | Active sessions: id, userId, token, expiresAt, ipAddress, userAgent |
| `account` | Auth credentials + OAuth: id, userId, accountId, providerId, tokens, passwords |
| `verification` | Email verification + password reset tokens: id, identifier, value, expiresAt |

These tables are managed by Better Auth — **do not create them manually**.

---

## Prerequisites

```bash
# Node.js >= 20
node --version

# PostgreSQL running and accessible
psql -h localhost -U postgres -c "SELECT 1"

# BETTER_AUTH_DB_URL set in .env
# Example:
BETTER_AUTH_DB_URL=postgresql://auth_user:auth_secret@localhost:5432/itemmania
```

---

## Local development

```bash
# 1. Ensure PostgreSQL is running (Docker example):
docker run -d --name itemmania-pg \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=itemmania \
  -p 5432:5432 \
  postgres:16

# 2. Set BETTER_AUTH_DB_URL in .env:
BETTER_AUTH_DB_URL=postgresql://postgres:postgres@localhost:5432/itemmania

# 3. Run the migration:
npx @better-auth/cli migrate

# 4. Verify (see Verification section below)

# 5. Start the dev server:
npm run dev
```

**Without a database (dev only):**

If `BETTER_AUTH_DB_URL` is not set, Better Auth uses in-memory storage. Sessions are lost on restart. This is acceptable for local development but **NOT for staging or production**.

---

## Staging

```bash
# 1. SSH into staging server or use CI pipeline.

# 2. Set environment variables:
export BETTER_AUTH_DB_URL="postgresql://auth_user:auth_secret@staging-db:5432/itemmania"
export BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export BETTER_AUTH_URL="https://staging-api.itemmania.com"

# 3. Run the migration:
npx @better-auth/cli migrate

# 4. Verify (see below).

# 5. Deploy the application.
```

---

## Production

```bash
# 1. Generate a production secret (do this ONCE, store in secrets manager):
openssl rand -hex 32
# → Store the output in your secrets manager (AWS SSM, Vault, etc.)

# 2. Set environment variables (via secrets manager / CI):
BETTER_AUTH_DB_URL="postgresql://auth_user:STRONG_PASSWORD@prod-db:5432/itemmania"
BETTER_AUTH_SECRET="<the-generated-secret>"
BETTER_AUTH_URL="https://api.itemmania.com"

# 3. Run the migration (from CI pipeline or bastion host):
npx @better-auth/cli migrate

# 4. Verify (see below).

# 5. Deploy the application.
```

**Production checklist:**
- [ ] `BETTER_AUTH_SECRET` is NOT the dev default
- [ ] `BETTER_AUTH_SECRET` is >= 32 characters
- [ ] `BETTER_AUTH_DB_URL` points to the production database
- [ ] `BETTER_AUTH_URL` is the production domain (HTTPS)
- [ ] Migration has been run
- [ ] All 4 tables exist (verified)

---

## Verification

### Option A: SQL query

```sql
-- Connect to the database and check tables exist:
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN ('user', 'session', 'account', 'verification')
ORDER BY table_name;

-- Expected output: 4 rows (account, session, user, verification)
```

### Option B: Better Auth health check

```bash
# After starting the server:
curl -s http://localhost:3000/api/auth/ok

# Expected: {"ok": true} or similar success response
```

### Option C: Application startup check

The application runs `verifyAuthConfig()` on startup. If auth is misconfigured:

- **Development/test:** warnings are logged but server starts
- **Production:** errors are logged and **server exits with code 1**

Check the startup logs for:
```
[AUTH] BETTER_AUTH_DB_URL not set — using in-memory auth storage.  ← warning (dev OK)
[AUTH] BETTER_AUTH_SECRET is the dev default.                      ← warning (dev OK)
[AUTH] Auth configuration check FAILED.                            ← fatal (production)
```

---

## Rollback

Better Auth migrations are forward-only. To roll back:

```sql
-- ⚠️ DESTRUCTIVE — drops all auth data (users, sessions, etc.)
DROP TABLE IF EXISTS verification CASCADE;
DROP TABLE IF EXISTS session CASCADE;
DROP TABLE IF EXISTS account CASCADE;
DROP TABLE IF EXISTS "user" CASCADE;
```

After dropping, re-run `npx @better-auth/cli migrate` to recreate.

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| `npx @better-auth/cli migrate` hangs | Check `BETTER_AUTH_DB_URL` is reachable. Try `psql` with the same URL. |
| Tables not created | Check the connection string includes the correct database name. |
| `relation "user" does not exist` at runtime | Migration was not run. Run `npx @better-auth/cli migrate`. |
| `BETTER_AUTH_SECRET` error at startup | Set a real secret: `openssl rand -hex 32`. |
| Sessions lost on restart | `BETTER_AUTH_DB_URL` is not set — Better Auth is using in-memory storage. |
