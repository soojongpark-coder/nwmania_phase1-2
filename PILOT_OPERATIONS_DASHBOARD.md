# Pilot Operations Dashboard

**Version:** 1.1
**Date:** 2026-04-02
**Endpoint:** `GET /api/v1/admin/pilot/dashboard`
**Access:** `authGuard` + `roleGuard(ADMIN)`
**Test suites:** 152 passed | **Tests:** 4,167 passed | **Failures:** 0

---

## Overview

The pilot operations dashboard is a single read-only endpoint that returns 8 metric blocks covering every critical dimension of the platform. It is designed for operator monitoring during the limited pilot (500-user beta cohort).

No business logic is executed. All data is read from existing repositories and aggregated in parallel. Suitable for polling every 30--60 seconds.

---

## How to use during pilot

### 1. Fetch the dashboard

```bash
curl -s -b session_cookie \
  https://<host>/api/v1/admin/pilot/dashboard | jq .
```

### 2. Check overall health

```json
{
  "success": true,
  "data": {
    "isHealthy": true,
    ...
  }
}
```

`isHealthy = true` means:
- Zero payment failures
- Zero unresolved reconciliation items
- Zero dangling reservations
- Zero wallet invariant violations

### 3. Review each block

Scroll through the 8 blocks below. Any non-zero value in a critical field warrants investigation.

---

## Block 1: Active trades by state

**Field:** `tradesByState`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `pending` | Trades awaiting payment initiation | > 50 sustained |
| `inPayment` | Payment in progress | > 20 sustained for 30+ min |
| `paymentFailed` | Payment failed, retry possible | > 10 |
| `inEscrow` | Payment complete, awaiting delivery | Normal |
| `waitingSeller` | Seller response required | > 10 for 24h+ |
| `disputed` | Under dispute | > 5 |
| `suspended` | Administratively suspended | Any |
| `completed` | Successfully completed | Normal |
| `cancelled` | Cancelled by buyer/seller | Normal |
| `cancelledExpired` | Cancelled due to timeout | > 20% of total |
| `totalActive` | All non-terminal trades | Monitor trend |
| `totalTerminal` | All completed/cancelled trades | Reference |

**Operator action:** If `disputed` or `suspended` > 0, check the dispute queue. If `paymentFailed` is rising, check payment gateway health.

---

## Block 2: Payment failures by reason

**Field:** `paymentFailures`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `failedCount` | Total FAILED payment requests | >= 1 |
| `pendingCount` | Payments still pending | High count = possible gateway lag |
| `succeededCount` | Successfully processed payments | Reference |
| `failureRate` | `failedCount / total * 100` | >= 5% |
| `sampleFailedIds` | Up to 10 failed payment IDs for inspection | Use with admin payment detail |

**Operator action:** If `failureRate >= 5%`, check `GET /api/v1/admin/payments/{id}` for each sample ID. Look at transaction history and error reasons. If `failureRate >= 15%`, trigger rollback per guardrails.

---

## Block 3: Dangling reservations

**Field:** `danglingReservations`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `danglingCount` | ACTIVE reservations past `expiresAt` | >= 1 |
| `totalActive` | Total active reservations (Phase 1: 0) | Reference |
| `sampleIds` | Up to 10 dangling reservation IDs | Use with admin reservation detail |

**Operator action:** If `danglingCount > 0`, check each reservation via `GET /api/v1/admin/reservations/{id}`. Confirm the linked trade is terminal. If so, submit `ADD_CORRECTION_MEMO` + `REQUEST_RECONCILIATION` via the correction dispatcher.

**Hard stop:** `danglingCount >= 4` triggers traffic halt per guardrails.

---

## Block 4: Reconciliation status

**Field:** `reconciliation`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `needsReconciliation` | Dual-write entries where secondary write failed after retries | >= 1 |
| `resolved` | Previously failed, now resolved | Reference |
| `total` | Total reconciliation log entries | Reference |
| `sampleEntityIds` | Up to 10 entity IDs needing reconciliation | Check legacy system |

**Operator action:** If `needsReconciliation > 0`, replay the failed writes to the legacy system manually. Verify both systems match, then confirm resolution.

**Hard stop:** >= 10 unresolved items within 1 hour.

---

## Block 5: Dispute counts by state

**Field:** `disputeCounts`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `raised` | Newly opened disputes | > 5 per day |
| `underReview` | Admin assigned, reviewing | Normal |
| `evidenceRequested` | Awaiting evidence from parties | Stale > 48h |
| `resolvedBuyer` | Resolved in buyer's favor | > 60% of resolved |
| `resolvedSeller` | Resolved in seller's favor | Reference |
| `cancelled` | Dispute cancelled | Reference |
| `totalOpen` | `raised + underReview + evidenceRequested` | > 10 |
| `totalResolved` | All resolved + cancelled | Reference |

**Operator action:** If `totalOpen > 10` or any dispute is > 48h old, escalate to CS lead. If `resolvedBuyer` > 60% of total resolved, investigate systemic seller quality issues.

---

## Block 6: Wallet invariant violations

**Field:** `walletViolations`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `walletsChecked` | Number of wallets scanned | Should match user count |
| `walletsHealthy` | Wallets passing all 6 invariant checks | Should equal `walletsChecked` |
| `walletsViolated` | Wallets with at least one violation | >= 1 |
| `violations[]` | List of `{ walletId, codes[] }` | Any |

**Invariant codes:**

| Code | Meaning |
|------|---------|
| `BALANCE_LEDGER_AVAILABLE` | Available balance does not match ledger replay |
| `BALANCE_LEDGER_RESERVED` | Reserved balance does not match ledger replay |
| `RESERVED_VS_ACTIVE_RESERVATIONS` | Reserved balance != sum of active reservations |
| `ORPHAN_RESERVATIONS` | Active reservation references terminal trade |
| `NEGATIVE_BALANCE` | Available or reserved balance is negative |
| `LAST_ENTRY_CONSISTENCY` | Last ledger entry's running balance doesn't match stored |

**Operator action:** Any violation is a **hard stop**. Freeze affected wallets. Engineering investigation required.

---

## Block 7: Authorization failures

**Field:** `authorizationFailures`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `total401` | Total unauthenticated requests (no session) | > 50/hour |
| `total403` | Total unauthorized requests (wrong role) | > 20/hour |
| `total429` | Total rate-limited requests | > 10/hour |
| `totalAuthFailures` | `total401 + total403` | > 50 |
| `recentFailures[]` | Last 20 auth failure events with timestamp, method, path, userId, IP, correlationId | Pattern analysis |

**Operator action:**
- **Single 401/403:** normal -- guards are working correctly.
- **Repeated 403 from same userId to different admin paths:** possible probing. Flag user for review.
- **Spike in 401:** possible session expiry wave or frontend bug.
- **Spike in 429:** possible DDoS or aggressive client. Check IP distribution.
- **> 200 auth failures/hour:** escalate to security.

---

## Block 8: Recent critical admin actions

**Field:** `adminActions`

| Field | Meaning | Alert if |
|-------|---------|----------|
| `totalActions` | Total correction actions recorded | Reference |
| `byStatus` | Breakdown: COMPLETED, FAILED, QUEUED, REJECTED | FAILED > 0 |
| `byActionType` | Breakdown: TRIGGER_RECOMPUTE, TRIGGER_RETRY, ADD_CORRECTION_MEMO, REQUEST_RECONCILIATION | Reference |
| `bySeverity` | Breakdown: LOW, MEDIUM, HIGH, CRITICAL | HIGH/CRITICAL > 0 |
| `recentActions[]` | Last 20 correction actions with correctionId, actionType, status, targetId, initiatedBy, severity, summary, executedAt | Audit trail |

**Operator action:**
- Review `recentActions` daily for unexpected patterns.
- Any `status: FAILED` correction needs follow-up -- the intended fix did not apply.
- Any `severity: HIGH` or `CRITICAL` action should be reviewed by engineering lead.
- Multiple `REQUEST_RECONCILIATION` entries suggest systemic dual-write issues.

---

## All endpoints at a glance

| Endpoint | Purpose | When to use |
|----------|---------|-------------|
| `GET /api/v1/admin/pilot/dashboard` | **Full 8-block dashboard** (this document) | Every 30--60 seconds during pilot |
| `GET /api/v1/admin/pilot/status` | Consistency + stability combined report | Deep investigation |
| `GET /api/v1/admin/pilot/consistency` | Trade-payment-wallet alignment detail | When dashboard shows mismatches |
| `GET /api/v1/admin/pilot/health` | Platform stability diagnostics | When dashboard shows unhealthy |
| `GET /api/v1/admin/pilot/go-no-go?...` | Launch readiness scoreboard | Pre-launch decision |
| `GET /api/v1/admin/trades/{id}` | Single trade detail | Investigating specific trade |
| `GET /api/v1/admin/payments/{id}` | Single payment detail | Investigating payment failure |
| `GET /api/v1/admin/wallets/users/{userId}` | Wallet balance + ledger | Verifying user wallet |
| `GET /api/v1/admin/reservations/{refId}` | Reservation lookup | Investigating dangling reservation |

---

## Recommended monitoring schedule

| Frequency | Action |
|-----------|--------|
| Every 30s | Automated poll of `/pilot/dashboard` (uptime monitor) |
| Every 5 min | Check `isHealthy` -- alert on `false` |
| Every 15 min | Review `authorizationFailures.totalAuthFailures` trend |
| Hourly | Review `adminActions.recentActions` |
| Daily | Full review of all 8 blocks by on-call engineer |
| Phase gate | Run `/pilot/go-no-go` with current static checks |

---

## Data sources

| Block | Repository / Store |
|-------|--------------------|
| tradesByState | `ITradeRepository.findByState()` |
| paymentFailures | `IPaymentRequestRepository.findByStatus()` |
| danglingReservations | `IWalletReservationRepository.findExpiredActive()` |
| reconciliation | `IDualWriteReconciliationLog.findByStatus()` |
| disputeCounts | `IDisputeRepository.findByState()` |
| walletViolations | `IWalletRepository` + `WalletInvariantValidator` |
| authorizationFailures | `IAuditEventStore` (in-memory, captures 401/403/429 from audit middleware) |
| adminActions | `ICorrectionLogRepository` (append-only correction audit log) |

---

## File map

| File | Purpose |
|------|---------|
| `src/query/pilot-dashboard/PilotDashboardReadModel.ts` | TypeScript interfaces for all 8 blocks |
| `src/query/pilot-dashboard/PilotDashboardService.ts` | Service that assembles the dashboard from repositories |
| `src/query/pilot-dashboard/PilotDashboardService.spec.ts` | 16 tests covering all 8 blocks |
| `src/query/pilot-dashboard/PilotGoNoGoScoreboard.ts` | Go/no-go evaluator consuming the dashboard |
| `src/query/pilot-dashboard/PilotGoNoGoScoreboard.spec.ts` | 12 tests for go/no-go logic |
| `src/infrastructure/audit/IAuditEventStore.ts` | Interface for queryable audit event store |
| `src/infrastructure/audit/InMemoryAuditEventStore.ts` | Bounded ring-buffer implementation |
| `src/infrastructure/audit/InMemoryAuditEventStore.spec.ts` | 7 tests for store behavior |
| `src/infrastructure/http/middleware/security.ts` | Audit log middleware (writes to store on 401/403/429) |
| `src/application/admin/corrections/ICorrectionLogRepository.ts` | Correction audit log interface |
| `src/application/admin/corrections/InMemoryCorrectionLogRepository.ts` | In-memory correction log |
| `src/application/admin/http/PilotStatusController.ts` | HTTP controller for all pilot endpoints |
| `src/application/admin/http/admin.router.ts` | Route registration with auth + role guards |
| `src/infrastructure/http/router.ts` | Root router wiring (constructs PilotDashboardService) |
| `src/app.ts` | App bootstrap (creates audit event store, wires to middleware + router) |
