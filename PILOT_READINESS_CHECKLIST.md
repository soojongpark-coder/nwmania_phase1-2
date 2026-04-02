# Pilot Readiness Checklist

**Generated:** 2026-04-02
**Test suites:** 141 passed | **Tests:** 3,955 passed | **Failures:** 0

---

## ✅ READY — Implemented and tested

### Domain Logic
- [x] Trade lifecycle (10 states, full state machine)
- [x] Wallet balance with available/reserved separation
- [x] Wallet ledger (append-only audit trail)
- [x] Wallet reservations (hold-settle-release with idempotency)
- [x] Payment processing (MILEAGE + external PG stub)
- [x] Payment idempotency
- [x] Listing domain (DRAFT → ACTIVE → SOLD_OUT → CLOSED)
- [x] Product attributes (flexible, typed, game-specific)
- [x] Account listing (separate aggregate, verification lifecycle)
- [x] Dispute domain (6 states, timeline, resolution)
- [x] Trade messages (append-only, dispute evidence support)

### Risk & Fraud
- [x] Rule-based risk engine (composable, pluggable)
- [x] Numeric risk scoring (0–100, 4 levels)
- [x] Grouped rules with weighted scoring
- [x] 3 advanced rules (multi-account, velocity, high-value account)
- [x] Explainable decision logs with per-rule contribution
- [x] RiskEvaluationOrchestrator (single integration point, logs all decisions)

### Authentication & Authorization
- [x] Better Auth integration (email/password, sessions, cookie cache)
- [x] Session middleware → RequestContext.setUserId()
- [x] authGuard on all customer routes
- [x] roleGuard on all admin routes (6 roles)
- [x] Controllers use RequestContext.getUserId() (not client-supplied)
- [x] Route protection matrix documented

### Admin & Operations
- [x] Admin trade/payment/wallet/reservation read services
- [x] Admin dispute read + action services (assign, review, resolve, memo)
- [x] User trade history (cross-domain enrichment)
- [x] Wallet audit with mismatch detection (5 checks)
- [x] Safe correction hooks (recompute, retry, memo, reconciliation)
- [x] Correction audit logging

### Infrastructure
- [x] Helmet security headers
- [x] CORS allowlist (configurable)
- [x] Rate limiting (configurable per-IP)
- [x] Configurable body size limits
- [x] Audit logging (every request: userId, IP, user-agent, duration)
- [x] Full observability (10 domain trace IDs, structured log entries)
- [x] Platform stability diagnostics (5 health checks)
- [x] Consistency dashboard (trade-payment-wallet alignment)
- [x] Duplicate settlement detection
- [x] Timeout job runner (payment, seller response, inactivity)
- [x] Read-through cache abstraction
- [x] Index planning (23 recommendations)

### Migration
- [x] Migration rule engine (5 rule types)
- [x] Per-operation routing (listing/trade/account/payment)
- [x] Cross-system consistency checker
- [x] Dual-write abstraction (feature-flag gated, off by default)

---

## ⚠️ GAPS — Blocking pilot rollout

### 🔴 CRITICAL (must fix before any production traffic)

| # | Gap | Impact | Effort |
|---|-----|--------|--------|
| 1 | **No real database** — all repositories are in-memory | Data lost on restart | High — implement Knex-backed repos for trade, wallet, payment |
| 2 | **Better Auth needs DB tables** — `npx @better-auth/cli migrate` not run | Signup/login won't work | Low — run migration against PostgreSQL |
| 3 | **ESM imports incomplete** — `tsc` build requires `.js` extensions on all 400+ files | Cannot deploy compiled JS | Medium — automated rewrite or keep tsx for production |
| 4 | **No HTTPS / TLS termination** — app listens on plain HTTP | Session cookies insecure | Low — configure reverse proxy (nginx/ALB) |
| 5 | **BETTER_AUTH_SECRET is dev default** — hardcoded fallback in auth.ts | Sessions can be forged | Low — set real secret in production env |
| 6 | **No payment gateway integration** — external PG is a stub | Can't process real payments | High — integrate Toss/KakaoPay |

### 🟡 HIGH (should fix for pilot, can defer briefly)

| # | Gap | Impact | Effort |
|---|-----|--------|--------|
| 7 | **No email delivery** — Better Auth email verification + password reset have no SMTP | Users can't verify email or reset password | Medium — configure SMTP transport |
| 8 | **No webhook handling** — external PG callbacks not implemented | Payment confirmation relies on polling | Medium |
| 9 | **Listing routes not mounted** — ListingController exists but no router registered | Can't create listings via API | Low — create listing.router.ts, mount in root router |
| 10 | **Dispute routes not mounted** — OpenDispute/ResolveDispute use cases exist but no HTTP routes | Can't open disputes via API | Low — create dispute router |
| 11 | **No input sanitization** — Zod validates structure but doesn't strip XSS | Stored XSS if values are rendered | Low — add `.trim()` + HTML escape in DTOs |
| 12 | **Rate limiter is IP-only** — no per-user rate limiting | Authenticated abuse not throttled | Low — add user-based limiter |

### 🟢 LOW (can launch pilot without, fix post-launch)

| # | Gap | Impact | Effort |
|---|-----|--------|--------|
| 13 | Notification domain is stub (no real SMS/email sending) | Users don't get trade alerts | Medium |
| 14 | No OAuth providers configured (Kakao, Naver, Google) | Users must use email/password only | Low per provider |
| 15 | No admin UI (all admin operations are API-only) | Operators need Postman/curl | Frontend team |
| 16 | No Elasticsearch for listing search (in-memory scan) | Search performance degrades with volume | High |
| 17 | No Kafka/event streaming (InProcessEventBus) | Events lost if process crashes | High |
| 18 | Read model query service interface exists but no implementation | Dashboard queries hit repos directly | Medium |
| 19 | Account listing routes not mounted | Account trading API not exposed | Low |
| 20 | Correction actions are QUEUED but no job processor | Recompute/retry/reconciliation don't execute | Medium |

---

## Minimum Viable Pilot

To run a **limited pilot** with real users (e.g., 1 game, MILEAGE-only, select beta testers):

### Must have (gaps 1–6):
1. Deploy PostgreSQL + run Knex migrations + Better Auth migration
2. Implement Knex-backed repositories for trade, wallet, payment
3. Either: deploy with `tsx` in production, or complete ESM import migration
4. TLS termination via reverse proxy
5. Set real BETTER_AUTH_SECRET
6. For MILEAGE-only pilot: stub PG is acceptable (no real external gateway needed)

### Should have (gaps 7–12):
7. SMTP for password reset at minimum
9. Mount listing and dispute routes
11. Input sanitization

### Nice to have:
- Everything in the LOW section

---

## Production Deployment Topology (recommended)

```
Internet → CloudFlare/ALB (TLS) → nginx (reverse proxy)
  → Node.js (tsx / compiled JS) on port 3000
  → PostgreSQL (trade_db, wallet_db, payment_db, auth_db)
  → Redis (session cache, rate limiter — optional for pilot)
```

---

## Test Command

```bash
node --experimental-vm-modules node_modules/jest/bin/jest.js --passWithNoTests
# 141 suites, 3955 tests, 0 failures
```
