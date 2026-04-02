# Pilot Go / No-Go Scorecard

**Version:** 1.0
**Date:** 2026-04-02
**Scope:** Limited pilot -- 1 game (MapleStory), MILEAGE-only, beta cohort (max 500 users)
**Audience:** Decision makers, engineering lead, product owner, finance/ops

---

## How to use this scorecard

1. An **engineer** fills in the "Actual" column by running the checks described in each row.
2. A **decision maker** reviews each section's verdict and the overall score at the bottom.
3. **Any single HARD STOP** overrides everything -- the pilot does not launch.
4. **CONDITIONAL** items are acceptable for a limited pilot but must be resolved before expansion.
5. Sign off at the bottom. No launch without all required signatures.

---

## Section 1: Authentication

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| A1 | Better Auth server instance running | `/api/auth/ok` returns 200 | Auth endpoint unreachable | ____ | [ ] GO  [ ] NO-GO |
| A2 | Production auth secret set | `BETTER_AUTH_SECRET` is not the dev default | Dev default secret in production | ____ | [ ] GO  [ ] NO-GO |
| A3 | Auth database tables migrated | `npx @better-auth/cli migrate` completed, `user` and `session` tables exist | Tables missing (signup/login fails) | ____ | [ ] GO  [ ] NO-GO |
| A4 | Session middleware active | All routes populate `RequestContext.getUserId()` from session cookie | userId is null on authenticated requests | ____ | [ ] GO  [ ] NO-GO |
| A5 | Unauthenticated requests rejected | `GET /api/v1/trades/:id` without cookie returns 401 | 200 returned to unauthenticated caller | ____ | [ ] GO  [ ] NO-GO |
| A6 | Cookie secure flag on | Session cookie has `Secure; HttpOnly; SameSite=Lax` in production | Cookie sent over cleartext HTTP | ____ | [ ] GO  [ ] NO-GO |
| A7 | TLS termination active | HTTPS on all external traffic (reverse proxy or load balancer) | Plain HTTP exposed to internet | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 2: Authorization

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| Z1 | Customer routes have `authGuard` | All 8 customer endpoints reject 401 without session | Any customer route accessible without login | ____ | [ ] GO  [ ] NO-GO |
| Z2 | Admin routes have `roleGuard` | All 12 admin endpoints reject 403 for `customer` role | Customer can access admin data | ____ | [ ] GO  [ ] NO-GO |
| Z3 | Wallet ownership enforced | User A cannot read User B's wallet via customer route | Cross-user wallet data leak | ____ | [ ] GO  [ ] NO-GO |
| Z4 | Trade access enforced | Only buyer and seller of a trade can access it via customer route | Third party can read trade details | ____ | [ ] GO  [ ] NO-GO |
| Z5 | Dispute resolution restricted | Only admin, cs_operator, fraud_reviewer can resolve disputes | Customer or seller resolves a dispute | ____ | [ ] GO  [ ] NO-GO |
| Z6 | Controllers use server-side identity | `buyerId`/`sellerId` come from `RequestContext.getUserId()`, not request body | Client can spoof identity | ____ | [ ] GO  [ ] NO-GO |
| Z7 | Admin correction restricted | General corrections require admin; reconciliation requires admin or finance_operator | Unauthorized role executes correction | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 3: Wallet Consistency

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| W1 | Ledger-balance agreement | For every wallet: replaying all ledger entries produces `availableBalance` and `reservedBalance` that match stored values | Any wallet diverges | ____ | [ ] GO  [ ] NO-GO |
| W2 | Reserved = active reservations | `reservedBalance` equals sum of all ACTIVE reservation amounts | Mismatch on any wallet | ____ | [ ] GO  [ ] NO-GO |
| W3 | No orphan reservations | Every ACTIVE reservation references a non-terminal trade | Reservation exists for completed/cancelled trade | ____ | [ ] GO  [ ] NO-GO |
| W4 | Non-negative balances | `availableBalance >= 0` and `reservedBalance >= 0` for all wallets | Negative balance on any wallet | ____ | [ ] GO  [ ] NO-GO |
| W5 | Last-entry consistency | Most recent ledger entry's running balance matches wallet stored balance | Running balance drift | ____ | [ ] GO  [ ] NO-GO |
| W6 | Zero dangling reservations | `GET /api/v1/admin/pilot/dashboard` reports `danglingCount = 0` | >= 4 dangling reservations | ____ | [ ] GO  [ ] NO-GO |
| W7 | Zero duplicate settlements | Consistency dashboard reports no duplicate `RESERVATION_SETTLED` entries for same reservation | Any duplicate settlement | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 4: Payment Consistency

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| P1 | Trade-payment alignment | Every IN_ESCROW trade has a SUCCEEDED payment; every PENDING/IN_PAYMENT trade has PENDING/PROCESSING payment | IN_ESCROW with FAILED payment | ____ | [ ] GO  [ ] NO-GO |
| P2 | Payment failure rate | < 5% over evaluation window | >= 15% failure rate | ____ | [ ] GO  [ ] NO-GO |
| P3 | Idempotency guard active | Duplicate `paymentRequestId` returns 409 or replays previous result; never creates second charge | Duplicate charge on same request | ____ | [ ] GO  [ ] NO-GO |
| P4 | No gateway-charged-but-wallet-not-debited | If payment gateway reports success, wallet must reflect debit | Gateway charged, wallet untouched (money leak) | ____ | [ ] GO  [ ] NO-GO |
| P5 | Payment timeout handling | Payments stuck in PROCESSING > 24h are cleared by TTL expiry or manual intervention | Payments stuck indefinitely with no resolution path | ____ | [ ] GO  [ ] NO-GO |
| P6 | Zero unresolved reconciliation items | `GET /api/v1/admin/pilot/dashboard` reports `needsReconciliation = 0` | >= 10 unresolved items within 1 hour | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 6 pass  /  [ ] NO-GO -- any fail

---

## Section 5: Trade State Integrity

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| T1 | State machine enforced | All 10 states reachable only via defined transitions; illegal transitions throw DomainException | Any illegal state transition succeeds | ____ | [ ] GO  [ ] NO-GO |
| T2 | Terminal states are final | COMPLETED, CANCELLED, CANCELLED_EXPIRED trades reject all further state changes | Terminal trade modified | ____ | [ ] GO  [ ] NO-GO |
| T3 | Buyer != seller | Trade creation rejects `buyerId === sellerId` | Self-trade created | ____ | [ ] GO  [ ] NO-GO |
| T4 | Suspended trades preserve origin | Every SUSPENDED trade records `suspendedFrom` state; non-suspended trades have no origin | Missing or spurious suspension origin | ____ | [ ] GO  [ ] NO-GO |
| T5 | Disputed trades are non-terminal | DISPUTED state does not set `isTerminal = true` | Disputed trade marked terminal (blocks resolution) | ____ | [ ] GO  [ ] NO-GO |
| T6 | Optimistic concurrency active | Concurrent updates to same trade with stale version are rejected | Silent overwrite (lost update) | ____ | [ ] GO  [ ] NO-GO |
| T7 | No stuck trades | Zero trades in non-terminal state beyond timeout window (1h for PENDING, 24h for IN_PAYMENT, 72h for IN_ESCROW) | >= 3 trades stuck beyond timeout | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 6: Dispute Handling

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| D1 | Dispute lifecycle complete | States: RAISED -> UNDER_REVIEW -> RESOLVED_BUYER/RESOLVED_SELLER or CANCELLED | Any state unreachable or transition broken | ____ | [ ] GO  [ ] NO-GO |
| D2 | Resolution authority enforced | Only admin, cs_operator, fraud_reviewer roles can resolve | Unauthorized resolution succeeds | ____ | [ ] GO  [ ] NO-GO |
| D3 | Idempotent resolution | Second resolution attempt for same dispute replays original result (200, same data) | Different outcome applied to same dispute | ____ | [ ] GO  [ ] NO-GO |
| D4 | Resolution audit logged | Every resolution attempt (accepted or rejected) logged with resolver, timestamp, outcome | Missing audit entry | ____ | [ ] GO  [ ] NO-GO |
| D5 | Settlement intent applied | RESOLVED_BUYER -> trade cancelled + refund intent; RESOLVED_SELLER -> trade completed | Resolution has no trade-level effect | ____ | [ ] GO  [ ] NO-GO |
| D6 | Dispute rate within bounds | < 5% of completed trades | >= 15% dispute rate (systemic seller problem) | ____ | [ ] GO  [ ] NO-GO |
| D7 | Resolution time acceptable | Average resolution < 48h | >= 4 disputes unresolved beyond 48h | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 7: Observability

| # | Check | Pass threshold | Hard stop if | Actual | Verdict |
|---|-------|---------------|-------------|--------|---------|
| O1 | Structured logging active | All log entries are JSON with `correlationId`, `timestamp`, `level` | Unstructured logs in production | ____ | [ ] GO  [ ] NO-GO |
| O2 | Correlation propagation | `correlationId` traces through buy-request -> payment -> wallet -> trade completion | Correlation lost mid-chain | ____ | [ ] GO  [ ] NO-GO |
| O3 | Audit log on every request | `auditLog` middleware emits `userId`, IP, path, method, statusCode, duration | Audit log disabled or missing fields | ____ | [ ] GO  [ ] NO-GO |
| O4 | Pilot status endpoint healthy | `GET /api/v1/admin/pilot/status` returns `isHealthy: true` | `isHealthy: false` with CRITICAL findings | ____ | [ ] GO  [ ] NO-GO |
| O5 | Dashboard all 6 blocks present | `GET /api/v1/admin/pilot/dashboard` returns tradesByState, paymentFailures, reconciliation, danglingReservations, disputeCounts, walletViolations | Any block missing or erroring | ____ | [ ] GO  [ ] NO-GO |
| O6 | Health endpoint responding | `GET /health` returns 200 with uptime and readiness info | Health endpoint down | ____ | [ ] GO  [ ] NO-GO |
| O7 | Diagnostic checks composable | At least 5 diagnostic checks registered and runnable via health endpoint | Diagnostics disabled | ____ | [ ] GO  [ ] NO-GO |

**Section verdict:** [ ] GO -- all 7 pass  /  [ ] NO-GO -- any fail

---

## Section 8: Hard Stop Conditions

A **single occurrence** of any condition below halts the pilot immediately. No exceptions.

| # | Condition | Detection method | Response |
|---|-----------|-----------------|----------|
| HS-1 | Wallet balance mismatch (ledger != stored) | `WalletInvariantValidator` or dashboard `walletViolations > 0` | Freeze affected wallets. Stop all new trades. Engineering investigation. |
| HS-2 | Duplicate settlement | Consistency dashboard `duplicateSettlements.length > 0` | Stop trades. Manual reconciliation of all affected wallets. |
| HS-3 | Gateway charged but wallet not debited | Manual audit or consistency check | Stop payments. Void gateway charge. Engineering escalation. |
| HS-4 | Different outcomes on same dispute | Dispute audit log shows 2 ACCEPTED entries with different outcomes | Stop dispute resolution. Data integrity investigation. |
| HS-5 | API error rate >= 1% for 5 continuous minutes | Log aggregation / APM monitoring | Redirect traffic to legacy. Check error logs. |
| HS-6 | Health endpoint returns unhealthy for 2+ checks | Uptime monitor on `/health` | Redirect traffic. Check infrastructure. |
| HS-7 | Session forgery detected | Auth audit shows invalid tokens producing unusual 401/403 patterns | Invalidate all sessions. Rotate `BETTER_AUTH_SECRET`. |
| HS-8 | Negative wallet balance | `WalletInvariantValidator` check W4 | Freeze wallet. Stop trades for affected user. |

---

## Section 9: Pilot Expansion Conditions

Advance to the next phase **only** when ALL conditions in the current phase are met for the required duration.

### Canary (25 users) -> Limited (125 users)

| # | Condition | Required duration |
|---|-----------|-------------------|
| E1 | Zero hard-stop events | 48 continuous hours |
| E2 | Zero wallet violations | 48 continuous hours |
| E3 | Payment failure rate < 5% | 48 continuous hours |
| E4 | Trade completion rate >= 80% | 48 continuous hours |
| E5 | API error rate (5xx) < 0.1% | 48 continuous hours |
| E6 | P95 response time < 500ms | 48 continuous hours |
| E7 | Zero unresolved reconciliation items | At time of gate review |
| E8 | Engineering lead sign-off | Documented |

### Limited (125 users) -> Expanded (500 users)

| # | Condition | Required duration |
|---|-----------|-------------------|
| E9 | All canary conditions still met | 5 continuous days |
| E10 | Dispute rate < 5% of trades | 5 continuous days |
| E11 | Dispute resolution time < 48h average | 5 continuous days |
| E12 | Zero trades stuck beyond timeout | 5 continuous days |
| E13 | Dangling reservations = 0 | 5 continuous days |
| E14 | Product owner sign-off | Documented |

### Expanded (500 users) -> GA decision

| # | Condition | Required duration |
|---|-----------|-------------------|
| E15 | All limited conditions still met | 7 continuous days |
| E16 | User satisfaction >= 4/5 from beta feedback | At time of review |
| E17 | Zero data loss incidents | 14 total pilot days |
| E18 | Refund failure rate = 0% | 7 continuous days |
| E19 | Security lead sign-off | Documented |
| E20 | Finance/ops sign-off | Documented |

---

## Section 10: Rollback Triggers

If any trigger fires, execute the rollback procedure below it.

| # | Trigger | Detection | Severity |
|---|---------|-----------|----------|
| RB-1 | Any Hard Stop condition (HS-1 through HS-8) | See Section 8 | CRITICAL |
| RB-2 | Payment success rate < 85% over 30 minutes | Dashboard `paymentFailures.failureRate > 15` | CRITICAL |
| RB-3 | >= 3 trades stuck in non-terminal state beyond timeout | Dashboard `tradesByState` manual check | HIGH |
| RB-4 | Risk BLOCK rate > 20/hour for 15 minutes | Log aggregation on risk decisions | HIGH |
| RB-5 | Authentication failure rate > 200/hour | Audit log aggregation on 401 responses | HIGH |
| RB-6 | >= 4 dangling reservations at any point | Dashboard `danglingReservations.danglingCount >= 4` | HIGH |
| RB-7 | >= 10 reconciliation items within 1 hour | Dashboard `reconciliation.needsReconciliation >= 10` | CRITICAL |

### Rollback procedure

```
1. SET migration override → LEGACY_PLATFORM
   (All new traffic routes to legacy system)

2. VERIFY no new trades on new platform
   → GET /api/v1/admin/pilot/dashboard → tradesByState.pending = 0

3. ALLOW in-flight trades to resolve naturally:
   - PENDING / IN_PAYMENT → timeout to CANCELLED_EXPIRED
   - IN_ESCROW → allow completion or cancellation
   - DISPUTED → continue resolution
   - COMPLETED / CANCELLED → no action (terminal)

4. RUN consistency check after drain:
   → GET /api/v1/admin/pilot/consistency

5. RECONCILE any mismatches via AdminCorrectionDispatcher

6. DOCUMENT in incident report
```

---

## Section 11: Summary Scorecard

Fill in after completing all section checks. Count GO and NO-GO per section.

| Section | Items | GO | NO-GO | Section verdict |
|---------|-------|----|-------|-----------------|
| 1. Authentication | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| 2. Authorization | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| 3. Wallet consistency | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| 4. Payment consistency | 6 | __ / 6 | __ | [ ] GO  [ ] NO-GO |
| 5. Trade state integrity | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| 6. Dispute handling | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| 7. Observability | 7 | __ / 7 | __ | [ ] GO  [ ] NO-GO |
| **TOTAL** | **48** | **__ / 48** | **__** | |

### Recommended thresholds

| Overall score | Decision |
|---------------|----------|
| 48 / 48 GO, zero hard stops | **GO** -- launch pilot |
| 45-47 / 48 GO, zero hard stops, remaining items are CONDITIONAL | **CONDITIONAL GO** -- launch with documented exceptions and remediation dates |
| Any hard stop condition present | **NO-GO** -- resolve before launch |
| Any section has >= 3 NO-GO items | **NO-GO** -- that section is not ready |
| Total NO-GO >= 5 across all sections | **NO-GO** -- systemic gaps remain |

---

## Section 12: Overall Decision

```
Date:       _______________
Evaluator:  _______________

Total GO:          ____ / 48
Total NO-GO:       ____
Hard stops found:  ____

OVERALL VERDICT:   [ ] GO     [ ] CONDITIONAL GO     [ ] NO-GO

If CONDITIONAL GO, list exceptions and remediation dates:

  1. ________________________________________________  Due: __________
  2. ________________________________________________  Due: __________
  3. ________________________________________________  Due: __________

If NO-GO, list blockers:

  1. ________________________________________________
  2. ________________________________________________
  3. ________________________________________________
```

---

## Sign-off

All required signatures must be collected before launch.

| Role | Name | Verdict | Date | Signature |
|------|------|---------|------|-----------|
| Engineering Lead | | [ ] GO  [ ] NO-GO | | |
| Product Owner | | [ ] GO  [ ] NO-GO | | |
| Security Lead | | [ ] GO  [ ] NO-GO | | |
| Finance / Ops | | [ ] GO  [ ] NO-GO | | |

**Any single NO-GO signature blocks the launch.**

---

## Quick reference: How to run each check

| Check group | Command or endpoint |
|-------------|---------------------|
| Auth health | `curl https://<host>/api/auth/ok` |
| Auth secret | Verify `BETTER_AUTH_SECRET` env var is not `super-secret-dev-key-change-in-production` |
| Auth tables | `SELECT count(*) FROM "user"; SELECT count(*) FROM "session";` |
| TLS | `curl -I https://<host>/health` -- verify `HTTP/2` or TLS handshake |
| Route guards | Run `auth-verification.spec.ts` (32 tests) and `policy-verification.spec.ts` (61 tests) |
| Wallet invariants | `GET /api/v1/admin/pilot/dashboard` -- check `walletViolations` block |
| Payment consistency | `GET /api/v1/admin/pilot/consistency` -- check `tradeRecords` for issues |
| Trade state | Run `TradeStateInvariantValidator.spec.ts` (32 tests) |
| Dispute lifecycle | Run `pilotRealisticScenarios.e2e.spec.ts` scenario 3 |
| Observability | `GET /api/v1/admin/pilot/status` -- check `isHealthy` |
| Dashboard | `GET /api/v1/admin/pilot/dashboard` -- verify all 6 blocks |
| Full test suite | `node --experimental-vm-modules node_modules/jest/bin/jest.js --passWithNoTests` |
| Go/no-go API | `GET /api/v1/admin/pilot/go-no-go?hasRealDatabase=true&hasAuthMigrated=true&...` |
