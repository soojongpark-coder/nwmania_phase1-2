# Operator Incident Playbook

**Version:** 1.0
**Generated:** 2026-04-02
**Audience:** CS operators, on-call engineers, fraud reviewers

---

## How to use this playbook

1. Identify the incident type from the table below.
2. Go to the matching section.
3. Follow the steps in order — do not skip.
4. Record every action you take in the incident log.
5. Escalate if the playbook says to or if something unexpected happens.

---

## Incident types

| Code | Incident | Severity | Who handles |
|------|----------|----------|-------------|
| INC-01 | Payment retry conflict | HIGH | On-call engineer |
| INC-02 | Dangling wallet reservation | HIGH | On-call engineer |
| INC-03 | Reconciliation failure | CRITICAL | On-call engineer + finance |
| INC-04 | Dispute resolution rollback | CRITICAL | On-call engineer + CS lead |

---

## INC-01: Payment Retry Conflict

### What happened

A payment was submitted twice for the same trade. The idempotency guard returned a 409 CONFLICT or the payment is in an inconsistent state (e.g., two PROCESSING records, or SUCCEEDED payment with no wallet deduction).

### Detection

- **Automated:** Consistency dashboard shows trade-payment mismatch at `GET /api/v1/admin/pilot/consistency`
- **User report:** Buyer says "I was charged twice" or "payment stuck on pending"
- **Log alert:** `"payment.process: already in progress"` or `"CONFLICT"` with `code: "IdempotencyKey"`

### Diagnostic steps

```
Step 1: Get the paymentRequestId from the user or alert.

Step 2: Check payment status.
  → GET /api/v1/admin/payments/{paymentRequestId}
  → Note: status, attemptCount, transaction list

Step 3: Check the linked trade.
  → GET /api/v1/admin/trades/{tradeId}
  → Note: state (should be IN_PAYMENT or IN_ESCROW)

Step 4: Check wallet balance.
  → GET /api/v1/admin/wallets/users/{buyerId}?currency=KRW
  → Note: availableBalance, reservedBalance
  → Compare to expected (pre-trade balance - trade amount)

Step 5: Run pilot status.
  → GET /api/v1/admin/pilot/status
  → Check consistency.tradeRecords for this tradeId
```

### Resolution paths

| Situation | Action |
|-----------|--------|
| Payment is SUCCEEDED, trade is IN_ESCROW, wallet deducted correctly | **No action needed.** The 409 was a safe idempotent rejection. Inform the user that only one charge went through. |
| Payment is PROCESSING (stuck) | Wait 5 minutes. If still PROCESSING, the original request likely crashed mid-flight. The idempotency store will mark it FAILED after TTL (24h). **Manual fix:** set the idempotency record to FAILED via admin correction, then retry. |
| Payment is SUCCEEDED but wallet NOT deducted | **CRITICAL.** The charge went through but the wallet reservation was not created. **Do NOT retry the payment.** Escalate to engineering. The wallet needs a manual credit or the payment needs a void/refund via the gateway. |
| Two SUCCEEDED transactions for the same paymentRequestId | **CRITICAL.** Double settlement. Escalate immediately. Run `GET /api/v1/admin/pilot/consistency` and look for `duplicateSettlements`. One transaction must be voided/refunded. |

### Escalation

- If wallet balance is wrong: **page engineering lead immediately**
- If double settlement detected: **page engineering + finance**
- Include: tradeId, paymentRequestId, buyerId, timestamps, and the diagnostic output

### Prevention

- Idempotency guard is active on `ProcessPaymentUseCase` — retries with the same `paymentRequestId` return cached results.
- Frontend must not generate a new `paymentRequestId` on retry — reuse the original.

---

## INC-02: Dangling Wallet Reservation

### What happened

A wallet reservation is in ACTIVE status but its expiry timestamp has passed. The funds are held but the trade is either completed, cancelled, or stuck.

### Detection

- **Automated:** `GET /api/v1/admin/pilot/health` shows `DANGLING_RESERVATIONS` finding with severity WARNING or CRITICAL
- **Automated:** `GET /api/v1/admin/pilot/consistency` shows `danglingReservations.count > 0`
- **User report:** Buyer says "my balance is wrong" or "funds are locked"

### Diagnostic steps

```
Step 1: Get the reservation IDs from the pilot status endpoint.
  → GET /api/v1/admin/pilot/status
  → Look at: consistency.danglingReservations.sampleIds

Step 2: For each reservation, find the linked trade.
  → GET /api/v1/admin/reservations/{referenceId}
  → The referenceId is typically a tradeId
  → Note: reservationId, walletId, amount, status, expiresAt

Step 3: Check the trade state.
  → GET /api/v1/admin/trades/{tradeId}
  → Note: state

Step 4: Check wallet balance vs expected.
  → GET /api/v1/admin/wallets/users/{userId}?currency=KRW
  → Reserved balance should match sum of active reservations
```

### Resolution paths

| Trade state | Reservation status | Action |
|-------------|-------------------|--------|
| COMPLETED | ACTIVE | **Should have been settled.** The completion flow missed the settlement step. Settle manually via admin correction: `TRIGGER_RECOMPUTE` on the wallet. |
| CANCELLED | ACTIVE | **Should have been released.** The cancellation flow missed the release step. Release manually via admin correction: `TRIGGER_RETRY` targeting the reservation. |
| CANCELLED_EXPIRED | ACTIVE | Same as CANCELLED — release the reservation. |
| IN_ESCROW | ACTIVE (not expired) | **Normal state.** The trade is still in progress. The reservation will be settled or released when the trade completes or cancels. No action needed unless the trade itself is stuck (see INC-01). |
| IN_ESCROW | ACTIVE (expired) | The timeout job should have expired this. Check if the timeout job is running. If not, restart it. The reservation will auto-expire on next job run. |
| Trade not found | ACTIVE | **Orphan reservation.** The trade was deleted or never created. Release the reservation manually and log a reconciliation memo. |

### Manual release procedure

```
1. Verify the trade is in a terminal state (COMPLETED, CANCELLED, CANCELLED_EXPIRED).
2. Record a correction memo:
   → POST admin correction: ADD_CORRECTION_MEMO
   → targetId: {walletId}
   → reason: "Releasing dangling reservation {reservationId} for trade {tradeId}"
3. Request reconciliation:
   → POST admin correction: REQUEST_RECONCILIATION
   → targetId: {walletId}
   → reason: "Dangling reservation {reservationId} — trade is {tradeState}"
4. Engineering team releases the reservation via the wallet aggregate.
5. Verify wallet balance is correct after release.
```

### Escalation

- If more than 10 dangling reservations: **page engineering** — the timeout job may be broken
- If wallet balance is negative after release: **page engineering + finance**

### Prevention

- Timeout job (`TradeTimeoutJobRunner`) runs every 1 minute and expires stale reservations.
- Verify the job is running: check logs for `"trade_timeout"` entries.

---

## INC-03: Reconciliation Failure

### What happened

The cross-system consistency checker or the dual-write reconciliation log detected a mismatch between the new platform and the legacy system (or within the new platform itself).

### Detection

- **Automated:** `GET /api/v1/admin/pilot/consistency` shows `isHealthy: false`
- **Automated:** Dual-write reconciliation log has entries with `status: NEEDS_RECONCILIATION`
- **Automated:** Wallet audit shows `BALANCE_LEDGER_AVAILABLE` or `BALANCE_LEDGER_RESERVED` violation

### Diagnostic steps

```
Step 1: Identify the scope.
  → GET /api/v1/admin/pilot/status
  → Note: criticalCount, warningCount, inconsistentTrades

Step 2: Get the specific mismatches.
  → GET /api/v1/admin/pilot/consistency
  → For each inconsistent trade record:
     → Note: tradeId, tradeState, payment.status, reservation.status, issues[]

Step 3: For wallet mismatches, run a full wallet audit.
  → Use AdminWalletAuditService.runFullAudit(walletId)
  → Note: findings[] — which invariant failed?

Step 4: Check dual-write reconciliation log (if dual-write is active).
  → Query InMemoryDualWriteReconciliationLog by entityId
  → Note: retryAttempts, secondaryError, status
```

### Resolution by mismatch type

| Mismatch | Severity | Action |
|----------|----------|--------|
| Trade is IN_ESCROW but payment is FAILED | CRITICAL | The payment gateway returned failure but the trade was not rolled back. Cancel the trade manually. |
| Trade is COMPLETED but payment is PENDING | CRITICAL | The trade was completed without payment confirmation. Suspend the trade, investigate gateway logs, then either confirm payment or reverse the completion. |
| Trade is CANCELLED but payment is SUCCEEDED | HIGH | Refund was not processed. Initiate a refund via admin correction: `TRIGGER_RETRY` on payment. |
| Wallet balance ≠ ledger replay | CRITICAL | Data corruption. **Stop all transactions on this wallet.** Freeze the wallet. Reconstruct the correct balance from the ledger and patch the wallet snapshot. |
| Wallet reserved ≠ active reservation sum | HIGH | Orphan reservation or missed settlement. Follow INC-02 procedure for each dangling reservation. |
| Dual-write secondary failed | MEDIUM | The legacy system is out of sync. The reconciliation entry records what needs to be replayed. Replay the failed write manually against legacy. |

### Escalation

- **Any wallet balance mismatch:** page engineering lead + finance immediately. This is a money-affecting issue.
- **3+ trade-payment mismatches:** page engineering — may indicate a systemic bug.
- **Dual-write failures > 10 in 1 hour:** disable dual-write flag and page engineering.

### Post-incident

1. Document every manual fix in the correction log (via AdminCorrectionDispatcher).
2. Add a correction memo to each affected entity.
3. Run `GET /api/v1/admin/pilot/status` to confirm `isHealthy: true` after fixes.
4. File an incident report with root cause analysis.

### Prevention

- Consistency dashboard runs automatically (every 5 minutes recommended).
- Wallet invariant validator runs as part of `PlatformStabilityDiagnosticsService`.
- Dual-write reconciliation log captures every secondary failure with retry count.

---

## INC-04: Dispute Resolution Rollback

### What happened

A dispute was resolved (RESOLVED_BUYER or RESOLVED_SELLER) but the trade-level impact or financial settlement failed or was applied incorrectly. The dispute shows as resolved but the trade state or wallet balance is wrong.

### Detection

- **User report:** Buyer says "dispute was resolved in my favor but I didn't get a refund"
- **User report:** Seller says "dispute resolved for me but trade shows CANCELLED"
- **Admin review:** Dispute resolution audit log shows `status: ACCEPTED` but trade state doesn't match expected impact

### Diagnostic steps

```
Step 1: Get the disputeId from the user or the audit log.

Step 2: Check dispute state.
  → Use AdminDisputeReadService.getDisputeById(disputeId)
  → Note: state, resolution.outcome, resolution.resolvedBy

Step 3: Check the linked trade state.
  → GET /api/v1/admin/trades/{tradeId}
  → Note: state
  → Compare to expected:
     BUYER_FAVOR   → trade should be CANCELLED
     SELLER_FAVOR  → trade should be COMPLETED
     CANCEL_TRADE  → trade should be CANCELLED
     MANUAL_REVIEW → trade should be DISPUTED (unchanged)

Step 4: Check settlement intent.
  → Look at the dispute resolution audit entry
  → financialOutcome field tells what SHOULD have happened

Step 5: Check wallet balance.
  → If BUYER_FAVOR: buyer should have received refund (funds returned)
  → If SELLER_FAVOR: escrowed funds should be released to seller
  → GET /api/v1/admin/wallets/users/{buyerId}?currency=KRW

Step 6: Check the dispute timeline.
  → Use AdminDisputeReadService.getDisputeTimeline(disputeId)
  → Look for gaps or unexpected entries
```

### Resolution by failure type

| Failure | Action |
|---------|--------|
| Dispute resolved but trade state not updated | The `ResolveDisputeUseCase` successfully called `dispute.resolveForBuyer()` but `trade.cancel()` or `trade.confirmDelivery()` failed. Re-apply the trade transition manually via the trade aggregate. |
| Trade updated but settlement not executed | The `settlementIntent` was recorded but the wallet action was not triggered. This is expected — settlement is deferred. Execute the settlement manually: release reservation (buyer favor) or settle reservation (seller favor). |
| Wrong outcome applied | A dispute was resolved SELLER_FAVOR but the trade was CANCELLED (or vice versa). This requires manual correction: 1) Record a correction memo on the dispute, 2) Reverse the incorrect trade state if possible, 3) Apply the correct state. **If the trade is already terminal, it cannot be reversed — escalate to engineering.** |
| Dispute resolved twice (different outcomes) | Check the idempotency: the second resolution should have been replayed (same outcome returned). If different outcomes were applied, this is a bug. Escalate to engineering. |
| Refund not processed after BUYER_FAVOR | The `settlementIntent: REFUND_BUYER` was set but no wallet release occurred. Check if the reservation still exists and is ACTIVE. If yes, release it. If it was already settled (funds left the wallet), a manual credit is needed. |

### Manual resolution procedure

```
1. Determine the correct outcome from the dispute resolution audit log.

2. If trade state is wrong:
   a. If trade is NOT terminal → apply correct transition via domain method
   b. If trade IS terminal → cannot reverse. Document and compensate.

3. If wallet action is missing:
   a. BUYER_FAVOR: release active reservation (returns funds to buyer)
   b. SELLER_FAVOR: settle active reservation (releases funds to seller)
   c. If reservation is already terminal: check ledger for the action.
      If missing, manual credit/debit is needed.

4. Record all actions:
   → POST admin correction: ADD_CORRECTION_MEMO on dispute, trade, and wallet
   → POST admin correction: REQUEST_RECONCILIATION if manual balance adjustment needed

5. Verify:
   → GET /api/v1/admin/pilot/status → isHealthy should be true
   → Wallet invariants should pass
```

### Escalation

- **Wrong outcome applied to a terminal trade:** page engineering — requires data patch
- **Double refund detected:** page engineering + finance — money has left the system twice
- **Settlement executed but ledger entry missing:** page engineering — ledger corruption

### Prevention

- Dispute resolution is idempotent: resolving the same dispute twice returns the cached result.
- Role authorization prevents unauthorized users from resolving disputes.
- Every resolution creates an audit entry in `DisputeResolutionAuditRepository`.
- `FinancialOutcome` is explicitly recorded — no ambiguity about what should happen.

---

## General incident response procedure

### For ALL incidents:

1. **Assess impact:** How many users affected? Is money at risk?
2. **Contain:** If money is at risk, halt new traffic to the affected flow (set migration rule to LEGACY_PLATFORM for that operation).
3. **Diagnose:** Follow the playbook steps above.
4. **Fix:** Apply the resolution. Record every action.
5. **Verify:** Run pilot status. Confirm `isHealthy: true`.
6. **Document:** File incident report within 24 hours.

### Severity → Response time

| Severity | Response time | Escalation |
|----------|-------------|------------|
| CRITICAL | Immediate (< 5 min) | Page on-call + engineering lead + finance (if money) |
| HIGH | 30 minutes | On-call engineer investigates |
| MEDIUM | 2 hours | Next business day if after hours |
| LOW | Next business day | Triage in daily standup |

### Key API endpoints for diagnosis

| Endpoint | Purpose |
|----------|---------|
| `GET /api/v1/admin/pilot/status` | Full consistency + stability report |
| `GET /api/v1/admin/pilot/consistency` | Trade-payment-wallet alignment |
| `GET /api/v1/admin/pilot/health` | Stability diagnostics |
| `GET /api/v1/admin/trades/{id}` | Trade detail |
| `GET /api/v1/admin/payments/{id}` | Payment detail |
| `GET /api/v1/admin/wallets/users/{userId}` | Wallet balance + ledger |
| `GET /api/v1/admin/reservations/{refId}` | Reservation lookup |

### Key log search queries

| Pattern | What it finds |
|---------|---------------|
| `"audit": true` | All audit log entries |
| `"payment.process"` | Payment processing operations |
| `"wallet.reserve"` | Wallet reservation operations |
| `"wallet.commit"` | Wallet settlement operations |
| `"dispute.resolve"` | Dispute resolution operations |
| `"CONFLICT"` | Idempotency conflicts |
| `"SECONDARY WRITE FAILED"` | Dual-write failures |
| `"Concurrency conflict"` | Optimistic locking retries |
