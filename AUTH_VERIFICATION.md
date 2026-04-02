# Auth Verification Plan

## Scope

Verify that the existing Better Auth integration correctly handles:
- Sign-in and session creation
- Session → RequestContext.getUserId() propagation
- authGuard (401 on unauthenticated)
- roleGuard (403 on wrong role)
- Role-specific admin route access

---

## Automated tests (in `auth-verification.spec.ts`)

| # | Test | What it proves |
|---|------|----------------|
| 1 | `checkAuthenticated('usr_123')` → null | Authenticated user passes guard |
| 2 | `checkAuthenticated(undefined)` → UNAUTHORIZED | No session → 401 |
| 3 | `checkAuthenticated('')` → UNAUTHORIZED | Empty userId → 401 |
| 4 | `checkRole(undefined, 'admin', ...)` → UNAUTHORIZED | No session → 401 before role check |
| 5 | `checkRole('usr', undefined, ...)` → FORBIDDEN | Session but no role → 403 |
| 6 | `checkRole('usr', 'customer', ADMIN_ROLES)` → FORBIDDEN | Customer cannot access admin → 403 |
| 7 | `checkRole('usr', 'seller', ADMIN_ROLES)` → FORBIDDEN | Seller cannot access admin → 403 |
| 8 | `checkRole('usr', 'admin', ADMIN_ROLES)` → null | Admin passes |
| 9 | `checkRole('usr', 'cs_operator', ADMIN_ROLES)` → null | CS operator passes |
| 10 | `checkRole('usr', 'fraud_reviewer', ADMIN_ROLES)` → null | Fraud reviewer passes |
| 11 | `checkRole('usr', 'finance_operator', ADMIN_ROLES)` → null | Finance operator passes |
| 12 | Wallet routes: admin + finance only | cs_operator and fraud_reviewer blocked |
| 13 | `getUserId()` undefined outside context | No context leakage |
| 14 | `getUserId()` undefined before `setUserId` | Not pre-populated |
| 15 | `getUserId()` returns value after `setUserId` | Session middleware bridge works |
| 16 | userId propagates across async boundaries | AsyncLocalStorage works |
| 17 | Concurrent contexts are isolated | No cross-request leakage |
| 18 | UserRole has exactly 6 values | Enum completeness |
| 19 | ADMIN_ROLES has 4 values | Admin set correct |
| 20 | Startup config check passes in test env | Dev defaults produce warnings, not errors |

---

## Manual verification steps

These require a running server with a PostgreSQL database and Better Auth tables migrated.

### Prerequisites

```bash
# 1. PostgreSQL running with BETTER_AUTH_DB_URL set
# 2. Tables migrated: npx @better-auth/cli migrate
# 3. Server running: npm run dev
```

### M1: Sign up a new user

```bash
curl -X POST http://localhost:3000/api/auth/sign-up/email \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test User",
    "email": "test@example.com",
    "password": "TestPassword123!"
  }'

# Expected: 200 with user object + session cookie in Set-Cookie header
# Verify: cookie name contains "better-auth"
```

### M2: Sign in

```bash
curl -X POST http://localhost:3000/api/auth/sign-in/email \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "TestPassword123!"
  }' \
  -c cookies.txt

# Expected: 200 with session data
# Verify: cookies.txt contains session cookie
```

### M3: Access protected route with session

```bash
curl -X POST http://localhost:3000/api/v1/buy-requests \
  -H "Content-Type: application/json" \
  -b cookies.txt \
  -d '{
    "sellerId": "usr_seller",
    "tradeType": "ITEM_FOR_CASH",
    "amount": 50000,
    "currency": "KRW",
    "paymentMethod": "MILEAGE",
    "idempotencyKey": "test-key-1"
  }'

# Expected: 201 (trade created, buyerId taken from session)
# Verify: response.data.trade.buyerId matches the signed-in user's ID
```

### M4: Access protected route WITHOUT session

```bash
curl -X POST http://localhost:3000/api/v1/buy-requests \
  -H "Content-Type: application/json" \
  -d '{
    "sellerId": "usr_seller",
    "tradeType": "ITEM_FOR_CASH",
    "amount": 50000,
    "currency": "KRW",
    "paymentMethod": "MILEAGE",
    "idempotencyKey": "test-key-2"
  }'

# Expected: 401 Unauthorized
# Response: { "success": false, "error": { "code": "UNAUTHORIZED" } }
```

### M5: Access admin route as customer (403)

```bash
# Sign in as the test user (role: customer by default)
curl -X GET http://localhost:3000/api/v1/admin/pilot/status \
  -b cookies.txt

# Expected: 403 Forbidden
# Response: { "success": false, "error": { "code": "FORBIDDEN" } }
```

### M6: Access admin route as admin

```bash
# First: manually set user role to 'admin' in the database:
#   UPDATE "user" SET role = 'admin' WHERE email = 'test@example.com';

# Sign in again to refresh session:
curl -X POST http://localhost:3000/api/auth/sign-in/email \
  -H "Content-Type: application/json" \
  -d '{"email": "test@example.com", "password": "TestPassword123!"}' \
  -c cookies.txt

# Access admin route:
curl -X GET http://localhost:3000/api/v1/admin/pilot/status \
  -b cookies.txt

# Expected: 200 with pilot status data
```

### M7: Verify Better Auth health

```bash
curl http://localhost:3000/api/auth/ok

# Expected: success response confirming Better Auth is operational
```

---

## Verification checklist

### Automated (run `npm test`)

- [ ] All 20+ auth tests in `auth-verification.spec.ts` pass
- [ ] All 149 existing test suites still pass
- [ ] No regressions in e2e tests

### Manual (run against staging/production)

- [ ] M1: Sign up succeeds, session cookie set
- [ ] M2: Sign in succeeds, session cookie set
- [ ] M3: Authenticated request populates buyerId from session
- [ ] M4: Unauthenticated request returns 401
- [ ] M5: Customer role returns 403 on admin routes
- [ ] M6: Admin role returns 200 on admin routes
- [ ] M7: `/api/auth/ok` returns success

### Role matrix verification

| Role | Customer routes | Admin trade | Admin wallet | Admin pilot |
|------|----------------|-------------|-------------|-------------|
| customer | ✅ 200 | ❌ 403 | ❌ 403 | ❌ 403 |
| seller | ✅ 200 | ❌ 403 | ❌ 403 | ❌ 403 |
| admin | ✅ 200 | ✅ 200 | ✅ 200 | ✅ 200 |
| cs_operator | ✅ 200 | ✅ 200 | ❌ 403 | ❌ 403 |
| fraud_reviewer | ✅ 200 | ✅ 200 | ❌ 403 | ❌ 403 |
| finance_operator | ✅ 200 | ✅ 200 | ✅ 200 | ❌ 403 |

---

## Files

| File | Purpose |
|------|---------|
| `auth-guard-core.ts` | Extracted pure guard logic for testability |
| `auth-verification.spec.ts` | 20+ automated tests covering all guard paths |
| `AUTH_VERIFICATION.md` | This document — manual + automated verification plan |
