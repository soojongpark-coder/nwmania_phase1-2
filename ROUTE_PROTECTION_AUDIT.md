# Route Protection Audit

**Audited:** 2026-04-02
**Total routes:** 20 (including Better Auth catch-all)
**Test suites:** 150 | **Tests:** 4,090 | **Failures:** 0

---

## Complete route matrix

### Public routes (no auth)

| # | Method | Path | Auth | Role | Ownership | Status |
|---|--------|------|------|------|-----------|--------|
| 1 | GET | `/health` | — | — | — | ✅ OK — probe |
| 2 | GET | `/health/ready` | — | — | — | ✅ OK — probe |
| 3 | ALL | `/api/auth/*` | Better Auth | — | — | ✅ OK — auth handler |

### Customer routes (authGuard)

| # | Method | Path | Auth | Role | Ownership | Status |
|---|--------|------|------|------|-----------|--------|
| 4 | POST | `/api/v1/trades` | authGuard | — | buyerId from session | ✅ OK |
| 5 | GET | `/api/v1/trades/:id` | authGuard | — | ⚠️ **ANY authenticated user** | **GAP-A** |
| 6 | POST | `/api/v1/buy-requests` | authGuard | — | buyerId from session | ✅ OK |
| 7 | POST | `/api/v1/payments/:id/process` | authGuard | — | ⚠️ **ANY authenticated user** | **GAP-B** |
| 8 | POST | `/api/v1/trades/:tradeId/complete` | authGuard | — | ⚠️ **ANY authenticated user** | **GAP-C** |
| 9 | POST | `/api/v1/trades/:tradeId/cancel` | authGuard | — | ⚠️ **ANY authenticated user** | **GAP-D** |
| 10 | GET | `/api/v1/wallets/:walletId/balance` | authGuard | — | ⚠️ **ANY authenticated user** | **GAP-E** |

### Admin routes (authGuard + roleGuard)

| # | Method | Path | Auth | Roles | Status |
|---|--------|------|------|-------|--------|
| 11 | GET | `/api/v1/admin/trades/:tradeId` | authGuard + roleGuard | admin, cs_op, fraud, finance | ✅ OK |
| 12 | GET | `/api/v1/admin/payments/:id` | authGuard + roleGuard | admin, cs_op, fraud, finance | ✅ OK |
| 13 | GET | `/api/v1/admin/wallets/users/:userId` | authGuard + roleGuard | admin, finance | ✅ OK |
| 14 | GET | `/api/v1/admin/reservations/:refId` | authGuard + roleGuard | admin, finance | ✅ OK |
| 15 | GET | `/api/v1/admin/pilot/status` | authGuard + roleGuard | admin | ✅ OK |
| 16 | GET | `/api/v1/admin/pilot/consistency` | authGuard + roleGuard | admin | ✅ OK |
| 17 | GET | `/api/v1/admin/pilot/health` | authGuard + roleGuard | admin | ✅ OK |
| 18 | GET | `/api/v1/admin/pilot/dashboard` | authGuard + roleGuard | admin | ✅ OK |
| 19 | GET | `/api/v1/admin/pilot/go-no-go` | authGuard + roleGuard | admin | ✅ OK |

---

## Identified gaps

### GAP-A: GET `/api/v1/trades/:id` — no ownership check

**Risk:** Any authenticated user can view any trade by guessing the UUID.

**Fix:** Controller should verify `RequestContext.getUserId()` is the trade's buyer or seller.

**Priority:** HIGH — leaks trade details to non-participants.

### GAP-B: POST `/api/v1/payments/:id/process` — no ownership check

**Risk:** Any authenticated user can trigger payment processing for any paymentRequestId.

**Fix:** Controller should verify the caller is the buyer of the linked trade.

**Priority:** CRITICAL — a non-participant could trigger payment on someone else's trade.

### GAP-C: POST `/api/v1/trades/:tradeId/complete` — no ownership check

**Risk:** Any authenticated user can complete any trade.

**Fix:** Controller should verify caller is the trade's buyer or seller.

**Priority:** CRITICAL — could release escrowed funds to the wrong party.

### GAP-D: POST `/api/v1/trades/:tradeId/cancel` — no ownership check

**Risk:** Any authenticated user can cancel any trade.

**Fix:** Controller should verify caller is the trade's buyer or seller.

**Priority:** CRITICAL — could cancel someone else's active trade.

### GAP-E: GET `/api/v1/wallets/:walletId/balance` — no ownership check

**Risk:** Any authenticated user can view any wallet balance by ID.

**Fix:** Controller should verify caller owns the wallet (userId matches).

**Priority:** HIGH — leaks financial data.

---

## Routes NOT yet mounted (no exposure risk)

These use cases exist but have no HTTP routes — they cannot be reached via API:

| Use case | Router exists? | Exposure |
|----------|---------------|----------|
| Listing create/search | No router | ❌ Not reachable |
| Dispute open/resolve | No router | ❌ Not reachable |
| Admin corrections | No router | ❌ Not reachable |
| Migration tools | No router | ❌ Not reachable |
| Account listing | No router | ❌ Not reachable |

These are safe — they can only be invoked via internal services or tests.

---

## Business authorization policy flags

These routes need **application-layer** ownership checks beyond auth/role guards. The check must happen in the **controller or use case**, not in middleware (because it requires loading the entity to determine ownership).

| Route | Policy needed |
|-------|---------------|
| GET `/api/v1/trades/:id` | Caller must be trade.buyerId or trade.sellerId |
| POST `/api/v1/payments/:id/process` | Caller must be the buyer of the linked trade |
| POST `/api/v1/trades/:tradeId/complete` | Caller must be trade.buyerId or trade.sellerId |
| POST `/api/v1/trades/:tradeId/cancel` | Caller must be trade.buyerId or trade.sellerId |
| GET `/api/v1/wallets/:walletId/balance` | Caller must be the wallet owner |

---

## Summary

| Category | Count | Status |
|----------|-------|--------|
| Public routes | 3 | ✅ All correct |
| authGuard routes | 7 | ⚠️ 5 need ownership checks |
| authGuard + roleGuard routes | 9 | ✅ All correct |
| Unmounted routes | 5+ | ✅ Not exposed |
