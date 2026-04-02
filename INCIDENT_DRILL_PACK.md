# Incident Drill Pack

**Purpose:** Practice detecting and resolving real incidents before pilot launch.
**Audience:** On-call engineers, CS operators, finance operators.
**Run time:** ~2 hours for all 6 drills.
**Prerequisite:** Access to admin API endpoints or the pilot dashboard.

---

## How to run a drill

1. Read the **Setup** section — create the simulated state.
2. Pretend you just received the **Alert**.
3. Follow the **Investigation** steps without looking at the answer first.
4. Compare your actions to the **Expected recovery** section.
5. Record pass/fail in the scorecard at the bottom.

---

## Drill 1: Payment retry conflict

### Setup

A buyer submits a payment, then retries before the first request completes (network timeout on their side).

**Simulated state:**
- Trade `T-001` is IN_PAYMENT
- PaymentRequest `P-001` is PROCESSING (first attempt in flight)
- A second request arrives with the same `paymentRequestId`

### Alert

```
Log entry:
  "CONFLICT" | "Operation payment.process with key P-001 is already in progress"
```

Dashboard: no visible issue yet (first request still running).

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | `GET /api/v1/admin/payments/P-001` | payment.status — is it PROCESSING, SUCCEEDED, or FAILED? |
| 2 | `GET /api/v1/admin/trades/T-001` | trade.state — is it still IN_PAYMENT or moved to IN_ESCROW? |
| 3 | `GET /api/v1/admin/wallets/users/{buyerId}` | Was the wallet debited once or twice? |
| 4 | Search logs: `"payment.process" AND "P-001"` | How many execution attempts? Check for `"started"` entries. |

### Expected recovery

| Payment status | Trade state | Action |
|----------------|-------------|--------|
| SUCCEEDED | IN_ESCROW | **No action.** The 409 was a safe idempotent rejection. Inform user only one charge occurred. |
| PROCESSING (stuck > 5 min) | IN_PAYMENT | Wait for TTL expiry (24h) or manually mark idempotency record as FAILED, then allow retry. |
| FAILED | IN_PAYMENT | Normal — user can retry. The idempotency store allows retry after FAILED. |

### Stop expansion if

- Wallet was debited twice for the same payment.
- Two SUCCEEDED transactions exist for the same paymentRequestId.

---

## Drill 2: Dangling wallet reservation

### Setup

A trade was cancelled, but the wallet reservation was not released (simulating a crash between trade cancellation and wallet release).

**Simulated state:**
- Trade `T-002` is CANCELLED
- Reservation `R-002` on wallet `W-002` is still ACTIVE
- Reservation `R-002` has `expiresAt` in the past

### Alert

```
Dashboard: GET /api/v1/admin/pilot/dashboard
  danglingReservations.danglingCount = 1
  danglingReservations.sampleIds = ["R-002"]
```

Or: `GET /api/v1/admin/pilot/health` shows `DANGLING_RESERVATIONS: WARNING`.

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | `GET /api/v1/admin/pilot/dashboard` | Confirm danglingCount > 0, get sampleIds. |
| 2 | `GET /api/v1/admin/reservations/T-002` | Find reservation R-002. Check status, amount, expiresAt. |
| 3 | `GET /api/v1/admin/trades/T-002` | Confirm trade is CANCELLED (terminal). |
| 4 | `GET /api/v1/admin/wallets/users/{buyerId}` | Check reservedBalance — does it include the dangling amount? |
| 5 | Search logs: `"wallet.release" AND "T-002"` | Was release ever attempted? Was there an error? |

### Expected recovery

1. Confirm trade is in a terminal state (CANCELLED, COMPLETED, or CANCELLED_EXPIRED).
2. If terminal: the reservation should have been released/settled but wasn't.
3. Submit admin correction: `ADD_CORRECTION_MEMO` on wallet W-002 — document the issue.
4. Submit admin correction: `REQUEST_RECONCILIATION` on wallet W-002 — trigger manual release.
5. Engineering releases the reservation via the wallet aggregate.
6. Verify: `GET /api/v1/admin/pilot/dashboard` → `danglingCount = 0`.

### Stop expansion if

- More than 10 dangling reservations appear within 1 hour.
- Any wallet has negative balance after release.

---

## Drill 3: Trade/payment mismatch

### Setup

A trade is IN_ESCROW but the payment record shows FAILED (simulating a state where the trade was advanced but payment confirmation was lost).

**Simulated state:**
- Trade `T-003` is IN_ESCROW
- PaymentRequest `P-003` is FAILED (no SUCCEEDED transaction)

### Alert

```
Dashboard: GET /api/v1/admin/pilot/consistency
  tradeRecords[i].tradeId = "T-003"
  tradeRecords[i].issues = ["Trade is IN_ESCROW but payment is FAILED"]
  tradeRecords[i].severity = "CRITICAL"
```

Or: `GET /api/v1/admin/pilot/status` → `isHealthy = false`, `criticalCount >= 1`.

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | `GET /api/v1/admin/pilot/consistency` | Find the specific trade record with issues. |
| 2 | `GET /api/v1/admin/trades/T-003` | Confirm state = IN_ESCROW. Check buyerId, sellerId. |
| 3 | `GET /api/v1/admin/payments/P-003` | Confirm status = FAILED. Check transaction list — was there ever a SUCCEEDED transaction? |
| 4 | `GET /api/v1/admin/wallets/users/{buyerId}` | Was the wallet actually debited? Check ledger for RESERVATION_SETTLED entries. |
| 5 | Search logs: `"payment.process" AND "P-003"` | What happened during processing? Look for gateway errors. |

### Expected recovery

| Wallet debited? | Payment gateway charged? | Action |
|-----------------|------------------------|--------|
| NO | NO | Cancel the trade. No money moved — safe to reset. |
| YES | NO | The wallet was debited without gateway confirmation. Reverse the wallet deduction (release reservation) and cancel the trade. |
| YES | YES (but record not updated) | The payment actually succeeded but the DB update failed. Update the payment record to SUCCEEDED and leave trade in IN_ESCROW. |
| NO | YES | The gateway charged but wallet wasn't debited. **Stop expansion.** Escalate to engineering. Void the gateway charge. |

### Stop expansion if

- 3 or more trade/payment mismatches appear.
- Any case where gateway charged but wallet not debited (money leak).

---

## Drill 4: Unresolved reconciliation item

### Setup

The dual-write system wrote to the primary (new platform) but the secondary (legacy) write failed after all retries.

**Simulated state:**
- Dual-write reconciliation log has 1 entry with `status: NEEDS_RECONCILIATION`
- `entityType: trade`, `entityId: T-004`
- `secondaryError: "Legacy DB connection timeout"`
- `retryAttempts: 2`, `retrySucceeded: false`

### Alert

```
Dashboard: GET /api/v1/admin/pilot/dashboard
  reconciliation.needsReconciliation = 1
  reconciliation.sampleEntityIds = ["T-004"]
```

Or: log entry `"DualWrite: SECONDARY WRITE FAILED after retries — reconciliation needed"`.

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | `GET /api/v1/admin/pilot/dashboard` | Confirm reconciliation.needsReconciliation > 0. |
| 2 | `GET /api/v1/admin/trades/T-004` | Confirm the trade exists and is in the correct state on the new platform. |
| 3 | Check legacy system | Does trade T-004 exist in legacy? If not, it needs to be replayed. |
| 4 | Search logs: `"DualWrite" AND "T-004"` | Get the operationName, error details, retry count. |

### Expected recovery

1. The primary write succeeded — the new platform is the source of truth.
2. Replay the failed write to legacy manually (or via script).
3. After replay, verify legacy and new platform match.
4. Mark the reconciliation entry as RESOLVED (or let the next dual-write run confirm).
5. Verify: `GET /api/v1/admin/pilot/dashboard` → `needsReconciliation = 0`.

### Stop expansion if

- More than 10 unresolved reconciliation items in 1 hour.
- Legacy system is completely unreachable (systemic failure, not transient).

---

## Drill 5: Unauthorized admin action attempt

### Setup

A user with `customer` role tries to access the admin pilot status endpoint.

**Simulated state:**
- User `usr_customer_1` is authenticated (valid session)
- User's role is `customer`
- User sends `GET /api/v1/admin/pilot/status`

### Alert

```
Audit log entry:
  "audit": true
  "userId": "usr_customer_1"
  "path": "/api/v1/admin/pilot/status"
  "statusCode": 403
```

Or: security monitoring shows elevated 403 rate.

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | Search logs: `"audit" AND "403" AND "usr_customer_1"` | How many 403s from this user? Which paths? |
| 2 | Check if the user's role is correct in the DB | `SELECT role FROM "user" WHERE id = 'usr_customer_1'` |
| 3 | Check if this was a UI bug or deliberate probe | Look at the sequence of requests from the same session. |

### Expected recovery

| Situation | Action |
|-----------|--------|
| UI bug (frontend sent request to wrong endpoint) | No security action. Fix the frontend. |
| Single accidental request | No action. The guard correctly rejected it. |
| Repeated probing (10+ attempts to different admin paths) | Flag the user for review. Consider temporary session revocation. |
| Role was wrong in DB (user should be admin) | Fix the role: `UPDATE "user" SET role = 'admin' WHERE id = ...` |

### Stop expansion if

- Never stop expansion for auth rejections — the guards are working correctly.
- Exception: if 403s indicate a session forgery attack (invalid tokens producing 401 then 403 patterns), escalate to security.

---

## Drill 6: Dispute resolution duplicate attempt

### Setup

An admin resolves a dispute, then the same or another admin tries to resolve it again.

**Simulated state:**
- Dispute `D-006` was resolved as RESOLVED_BUYER by admin_1
- Admin_2 submits another resolution request for the same dispute

### Alert

```
Log entry:
  "dispute.resolve: already resolved (idempotent replay)"
  disputeId: "D-006"
```

Or: the second attempt returns 200 with the original resolution (idempotent replay, not error).

### Investigation

| Step | Tool | What to check |
|------|------|---------------|
| 1 | `GET /api/v1/admin/trades/{tradeId}` | What state is the trade in? Was the trade impact applied correctly? |
| 2 | Check dispute resolution audit log | How many ACCEPTED entries for D-006? Should be exactly 1. |
| 3 | Search logs: `"dispute.resolve" AND "D-006"` | Count `"started"` entries — more than 1 means duplicate attempt. |
| 4 | Check the second response | Did it return the original resolution or a new one? |

### Expected recovery

| Second attempt result | Action |
|----------------------|--------|
| 200 with same resolution data (idempotent replay) | **No action.** System correctly replayed the cached result. The second admin sees the same outcome. |
| Error (CONFLICT — dispute not in UNDER_REVIEW) | **No action.** The state machine correctly rejected the transition. |
| 200 with DIFFERENT resolution data | **CRITICAL BUG.** The idempotency failed. Two different outcomes were applied. Escalate immediately. |

### Stop expansion if

- Different outcomes applied to the same dispute (indicates idempotency failure).
- Dispute audit log shows two ACCEPTED entries with different outcomes for the same disputeId.

---

## Drill scorecard

```
Date: ___________
Operator: ___________

Drill 1 — Payment retry conflict:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Drill 2 — Dangling reservation:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Drill 3 — Trade/payment mismatch:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Drill 4 — Reconciliation failure:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Drill 5 — Unauthorized admin access:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Drill 6 — Dispute resolution duplicate:
  Detection time:   _____ minutes
  Correct diagnosis: [ ] YES  [ ] NO
  Correct recovery:  [ ] YES  [ ] NO
  Notes: ___________

Overall:
  Drills passed: _____ / 6
  Average detection time: _____ minutes
  Readiness verdict: [ ] READY  [ ] NEEDS PRACTICE

Sign-off: ___________
```

---

## Quick reference: Key endpoints for all drills

| Endpoint | Use for |
|----------|---------|
| `GET /api/v1/admin/pilot/status` | Overall health + consistency + stability |
| `GET /api/v1/admin/pilot/dashboard` | All 6 metric blocks (trades, payments, reservations, disputes, wallets, recon) |
| `GET /api/v1/admin/pilot/consistency` | Trade-payment-wallet alignment detail |
| `GET /api/v1/admin/pilot/health` | Diagnostic check findings |
| `GET /api/v1/admin/pilot/go-no-go?...` | Launch readiness scoreboard |
| `GET /api/v1/admin/trades/{id}` | Single trade inspection |
| `GET /api/v1/admin/payments/{id}` | Single payment inspection |
| `GET /api/v1/admin/wallets/users/{userId}` | Wallet balance + ledger |
| `GET /api/v1/admin/reservations/{refId}` | Reservation lookup |

## Quick reference: Key log search patterns

| Pattern | What it finds |
|---------|---------------|
| `"audit": true, "statusCode": 403` | Unauthorized access attempts |
| `"CONFLICT"` | Idempotency rejections |
| `"SECONDARY WRITE FAILED"` | Dual-write failures |
| `"Concurrency conflict"` | Optimistic lock retries |
| `"payment.process" AND "started"` | Payment processing attempts |
| `"dispute.resolve" AND "already resolved"` | Idempotent dispute replays |
| `"wallet.reserve" AND "wallet not found"` | Missing wallet errors |
| `"DANGLING_RESERVATIONS"` | Diagnostic check findings |
