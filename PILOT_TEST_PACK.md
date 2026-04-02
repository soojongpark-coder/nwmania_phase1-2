# Pilot Test Pack

**Version:** 1.0
**Date:** 2026-04-02
**Automated tests:** 151 suites, 4,151 tests, 0 failures
**E2E scenario tests:** `pilotTestPack.e2e.spec.ts` (7 tests) + `pilotRealisticScenarios.e2e.spec.ts` (6 tests)

---

## How to run

### Automated (all scenarios that can be automated)

```bash
# Full test suite (includes all pilot scenarios):
node --experimental-vm-modules node_modules/jest/bin/jest.js --passWithNoTests

# Pilot scenarios only:
node --experimental-vm-modules node_modules/jest/bin/jest.js pilotTestPack pilotRealisticScenarios

# Expected: 0 failures
```

### Manual (requires running server + PostgreSQL)

```bash
# Prerequisites:
#   1. PostgreSQL running with BETTER_AUTH_DB_URL set
#   2. npx @better-auth/cli migrate
#   3. npm run dev

# Then follow the manual steps in Section 3 below.
```

---

## Sample test data

```
Buyer A:    usr_buyer_pilot_a     (wallet balance: 200,000 KRW)
Buyer B:    usr_buyer_pilot_b     (wallet balance: 100,000 KRW)
Seller 1:   usr_seller_pilot_1
Seller 2:   usr_seller_pilot_2
Admin:      usr_admin_pilot       (role: admin)
CS Agent:   usr_cs_pilot          (role: cs_operator)

Trade amount:  50,000 KRW
Currency:      KRW
Payment method: MILEAGE
Game:          maplestory
```

---

## Section 1: Scenario execution sequence

Each scenario builds on the previous one. Run in order.

### Scenario 1 — Create listing

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 1.1 | Seed seller wallet | Auto | Wallet created | walletId returned |
| 1.2 | Create listing via `Listing.create()` | Auto | Listing in DRAFT | status = DRAFT, sellerId matches |
| 1.3 | Publish listing | Auto | Listing in ACTIVE | status = ACTIVE, isPurchasable = true |
| 1.4 | Verify attributes set | Auto | Attributes stored | attributeCount >= 0 |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (listing created as part of buy flow). Standalone listing creation testable via `CreateListingUseCase` unit tests.

**Note:** Listing HTTP routes are not yet mounted. Creation is via use case directly.

---

### Scenario 2 — Create buy request

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 2.1 | Seed buyer wallet with 200,000 KRW | Auto | Wallet funded | availableBalance = 200,000 |
| 2.2 | POST `/api/v1/buy-requests` | Auto | 201 Created | trade.state = IN_PAYMENT |
| 2.3 | Verify PaymentRequest created | Auto | payment.status = PENDING | paymentId returned |
| 2.4 | Verify idempotency (same key) | Auto | 200 or 409 | No duplicate trade created |
| 2.5 | Verify duplicate buyer-seller pair rejected | Auto | 409 Conflict | error.code = CONFLICT |

**Automation:** Fully automated in `pilotTestPack.e2e.spec.ts` (Flow 5, Flow 6).

---

### Scenario 3 — Payment request + wallet reserve

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 3.1 | POST `/api/v1/payments/{paymentId}/process` | Auto | 200 OK | payment.status = SUCCEEDED |
| 3.2 | Verify wallet balance reduced | Auto | available + reserved decreased | Balance = 200k - 50k = 150k |
| 3.3 | Verify wallet invariants hold | Auto | WalletInvariantValidator.validate() | isValid = true |
| 3.4 | Verify ledger entry created | Auto | RESERVATION_CREATED + RESERVATION_SETTLED | entries count increased |
| 3.5 | Verify trade moved to IN_ESCROW | Auto | GET `/api/v1/trades/{tradeId}` | state = IN_ESCROW |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 1).

---

### Scenario 4 — Trade completion + wallet commit

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 4.1 | Call `trade.confirmDelivery()` | Auto | Trade state = COMPLETED | isTerminal = true |
| 4.2 | Verify wallet balance final | Auto | Balance reflects settlement | available + reserved = 150k |
| 4.3 | Verify trade via GET endpoint | Auto | state = COMPLETED | GET returns COMPLETED |
| 4.4 | Verify wallet invariants | Auto | All invariants pass | isValid = true |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 1). MILEAGE settles during payment processing, so completion is a trade-level operation.

---

### Scenario 5 — Trade cancellation + wallet release

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 5.1 | Create new buy request (different seller) | Auto | 201 | new tradeId |
| 5.2 | Process payment | Auto | 200 | IN_ESCROW |
| 5.3 | POST `/api/v1/trades/{tradeId}/cancel` | Auto | 200 | state = CANCELLED |
| 5.4 | Verify wallet invariants | Auto | All pass | isValid = true |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 2).

---

### Scenario 6 — Dispute open

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 6.1 | Create trade + process payment (new pair) | Auto | IN_ESCROW | tradeId |
| 6.2 | Open dispute via `OpenDisputeUseCase` | Auto | dispute.state = RAISED | disputeId returned |
| 6.3 | Verify trade moved to DISPUTED | Auto | trade.state = DISPUTED | isTerminal = false |
| 6.4 | Verify buyer is the raiser | Auto | raisedByUserId = buyerId | matches |
| 6.5 | Verify wallet invariants | Auto | All pass | isValid = true |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 3).

**Note:** Dispute HTTP routes are not yet mounted. Open/resolve is via use case directly.

---

### Scenario 7 — Dispute resolve

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 7.1 | Start review (assign admin) | Auto | state = UNDER_REVIEW | assignedTo set |
| 7.2 | Resolve in buyer favor | Auto | state = RESOLVED_BUYER | settlementIntent = REFUND_BUYER |
| 7.3 | Verify trade state = CANCELLED | Auto | Trade cancelled by resolution | isTerminal = true |
| 7.4 | Verify dispute timeline has entries | Auto | timeline.length >= 3 | RAISED + REVIEW_STARTED + RESOLVED |
| 7.5 | Verify wallet invariants | Auto | All pass | isValid = true |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 3).

---

### Scenario 8 — Admin inspection

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 8.1 | GET `/api/v1/admin/trades/{tradeId}` | Auto | 200 | trade data complete |
| 8.2 | GET `/api/v1/admin/payments/{paymentId}` | Auto | 200 | payment data complete |
| 8.3 | GET `/api/v1/admin/wallets/users/{userId}` | Auto | 200 | wallet data complete |
| 8.4 | GET `/api/v1/admin/pilot/status` | Auto | 200 | consistency + stability |
| 8.5 | GET `/api/v1/admin/pilot/dashboard` | Auto | 200 | all 6 metric blocks present |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 5) and `pilotTestPack.e2e.spec.ts` (Flow 4).

---

### Scenario 9 — Consistency dashboard verification

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 9.1 | GET `/api/v1/admin/pilot/status` | Auto | isHealthy = true | No critical findings |
| 9.2 | Check trade-payment alignment | Auto | 0 mismatches | inconsistentTrades = 0 |
| 9.3 | Check dangling reservations | Auto | 0 dangling | danglingReservations.count = 0 |
| 9.4 | Check duplicate settlements | Auto | 0 duplicates | duplicateSettlements = [] |
| 9.5 | Check wallet violations | Auto | 0 violations | walletsViolated = 0 |

**Automation:** Fully automated — the pilot status endpoint is called in e2e tests.

---

### Scenario 10 — Multi-buyer isolation

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 10.1 | Buyer A creates trade (50k) | Auto | tradeId A | IN_PAYMENT |
| 10.2 | Buyer B creates trade (30k) | Auto | tradeId B | IN_PAYMENT |
| 10.3 | Both process payment | Auto | Both IN_ESCROW | Different tradeIds |
| 10.4 | Buyer A balance = 150k | Auto | Wallet A correct | 200k - 50k |
| 10.5 | Buyer B balance = 70k | Auto | Wallet B correct | 100k - 30k |
| 10.6 | Verify wallets are isolated | Auto | No cross-contamination | Each wallet independent |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 4).

---

### Scenario 11 — Sequential trade stress

| Step | Action | Type | Expected result | Pass criteria |
|------|--------|------|----------------|---------------|
| 11.1 | Buyer executes 3 sequential trades (50k each) | Auto | 3 trades IN_ESCROW | All tradeIds distinct |
| 11.2 | Wallet balance = 50k (200k - 3×50k) | Auto | Balance correct | available + reserved = 50k |
| 11.3 | Ledger has 7+ entries | Auto | Correct count | 1 credit + 3×(reserve + settle) |
| 11.4 | Wallet invariants hold | Auto | All pass | isValid = true |

**Automation:** Fully automated in `pilotRealisticScenarios.e2e.spec.ts` (Scenario 6).

---

## Section 2: Manual-only verification steps

These require a running server with Better Auth + PostgreSQL.

| # | Step | Expected | Pass criteria |
|---|------|----------|---------------|
| M1 | Sign up user via `/api/auth/sign-up/email` | 200 + session cookie | User created in DB |
| M2 | Sign in via `/api/auth/sign-in/email` | 200 + session cookie | Session active |
| M3 | Authenticated buy request with session cookie | 201 | buyerId = session user |
| M4 | Unauthenticated buy request (no cookie) | 401 | Rejected |
| M5 | Customer accessing admin route | 403 | Rejected |
| M6 | Admin accessing admin route | 200 | Data returned |
| M7 | `/api/auth/ok` health check | Success | Better Auth running |

See `AUTH_VERIFICATION.md` for detailed curl commands.

---

## Section 3: Pass/fail criteria

### Automated — PASS if:

- [ ] All 151 test suites pass (0 failures)
- [ ] `pilotTestPack.e2e.spec.ts`: 7/7 pass
- [ ] `pilotRealisticScenarios.e2e.spec.ts`: 6/6 pass
- [ ] `auth-verification.spec.ts`: all pass
- [ ] `policy-verification.spec.ts`: all pass
- [ ] `WalletInvariantValidator.spec.ts`: all pass
- [ ] `TradeStateInvariantValidator.spec.ts`: all pass
- [ ] Consistency dashboard returns `isHealthy: true` after all scenarios

### Manual — PASS if:

- [ ] M1–M7 all produce expected results
- [ ] No wallet balance mismatches detected
- [ ] No duplicate settlements detected
- [ ] No dangling reservations after scenario completion

### Overall — PASS if:

- [ ] All automated criteria met
- [ ] All manual criteria met
- [ ] Go/no-go scoreboard returns `GO` (with `hasRealDatabase=true`, etc.)

---

## Section 4: Test file map

| File | Scenarios covered | Tests |
|------|------------------|-------|
| `pilotTestPack.e2e.spec.ts` | Buy→pay→complete, cancel, dispute, admin, idempotency, state guards | 7 |
| `pilotRealisticScenarios.e2e.spec.ts` | Full lifecycle+wallet, cancel+refund, dispute lifecycle, multi-buyer, admin audit, 3-trade stress | 6 |
| `auth-verification.spec.ts` | Auth guards, role checks, RequestContext, startup config | 32 |
| `policy-verification.spec.ts` | All 5 business authorization policies | 61 |
| `WalletInvariantValidator.spec.ts` | Ledger replay, balance checks, concurrency, retry | 13 |
| `TradeStateInvariantValidator.spec.ts` | All illegal transitions, state coherence | 32 |
| `CorrelationPropagation.spec.ts` | Trace ID propagation across async boundaries | 4 |
| `OperationIdempotencyGuard.spec.ts` | Payment retry, concurrent duplicate, failure recovery | 8 |
| `PilotDashboardService.spec.ts` | Dashboard metric blocks | 5 |
| `PilotGoNoGoScoreboard.spec.ts` | Go/no-go scoring | 12 |
| `PlatformConsistencyDashboardService.spec.ts` | Trade-payment alignment, duplicate settlement | 14 |

---

## Section 5: Execution log template

Use this template to record results during pilot testing:

```
Date: ___________
Tester: ___________
Environment: [ ] Local  [ ] Staging  [ ] Production

Automated suite:
  Total suites: _____ / 151
  Total tests:  _____ / 4,151
  Failures:     _____
  Duration:     _____ seconds

Scenario results:
  S1  Create listing:              [ ] PASS  [ ] FAIL  Notes: ___________
  S2  Buy request:                 [ ] PASS  [ ] FAIL  Notes: ___________
  S3  Payment + wallet reserve:    [ ] PASS  [ ] FAIL  Notes: ___________
  S4  Trade completion:            [ ] PASS  [ ] FAIL  Notes: ___________
  S5  Trade cancellation:          [ ] PASS  [ ] FAIL  Notes: ___________
  S6  Dispute open:                [ ] PASS  [ ] FAIL  Notes: ___________
  S7  Dispute resolve:             [ ] PASS  [ ] FAIL  Notes: ___________
  S8  Admin inspection:            [ ] PASS  [ ] FAIL  Notes: ___________
  S9  Consistency dashboard:       [ ] PASS  [ ] FAIL  Notes: ___________
  S10 Multi-buyer isolation:       [ ] PASS  [ ] FAIL  Notes: ___________
  S11 Sequential trade stress:     [ ] PASS  [ ] FAIL  Notes: ___________

Manual verification:
  M1 Sign up:                      [ ] PASS  [ ] FAIL  Notes: ___________
  M2 Sign in:                      [ ] PASS  [ ] FAIL  Notes: ___________
  M3 Authenticated request:        [ ] PASS  [ ] FAIL  Notes: ___________
  M4 Unauthenticated (401):        [ ] PASS  [ ] FAIL  Notes: ___________
  M5 Customer → admin (403):       [ ] PASS  [ ] FAIL  Notes: ___________
  M6 Admin → admin (200):          [ ] PASS  [ ] FAIL  Notes: ___________
  M7 Better Auth health:           [ ] PASS  [ ] FAIL  Notes: ___________

Overall verdict:                   [ ] PASS  [ ] FAIL

Sign-off: ___________
```
