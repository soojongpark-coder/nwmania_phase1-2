# Pilot Rollout Guardrails & Stop Conditions

**Generated:** 2026-04-02
**Scope:** Limited pilot — 1 game, MILEAGE-only, beta testers (max 500 users)

---

## 1. Rollout Phases

| Phase | Duration | Traffic | Criteria to advance |
|-------|----------|---------|---------------------|
| **Canary** | Day 1–2 | 5% of beta cohort (~25 users) | Zero CRITICAL alerts for 48h |
| **Limited** | Day 3–7 | 25% of beta cohort (~125 users) | All metrics within thresholds for 5 days |
| **Expanded** | Day 8–14 | 100% of beta cohort (~500 users) | All metrics within thresholds for 7 days |
| **GA decision** | Day 15 | — | Review report; decide full rollout or extend pilot |

Each phase requires **explicit sign-off** before advancing. No automatic promotion.

---

## 2. Metrics Thresholds

### 2.1 Availability

| Metric | Green | Yellow (investigate) | Red (stop) |
|--------|-------|---------------------|------------|
| `/health` uptime | ≥ 99.9% | < 99.9% | < 99.0% |
| API error rate (5xx) | < 0.1% | ≥ 0.1% | ≥ 1.0% |
| P95 response time | < 500ms | ≥ 500ms | ≥ 2000ms |
| P99 response time | < 1000ms | ≥ 1000ms | ≥ 5000ms |

### 2.2 Trade Integrity

| Metric | Green | Yellow | Red (stop) |
|--------|-------|--------|------------|
| Trade-payment consistency (from pilot status endpoint) | 0 mismatches | 1–2 mismatches | ≥ 3 mismatches |
| Dangling wallet reservations | 0 | 1–3 | ≥ 4 |
| Duplicate settlements | 0 | — | ≥ 1 (immediate stop) |
| Trades stuck in non-terminal state > 1h | 0 | 1–5 | ≥ 6 |
| Failed payment rate | < 5% | ≥ 5% | ≥ 15% |

### 2.3 Financial

| Metric | Green | Yellow | Red (stop) |
|--------|-------|--------|------------|
| Wallet balance mismatches (from audit) | 0 | — | ≥ 1 (immediate stop) |
| Ledger-balance divergence | 0 | — | ≥ 1 (immediate stop) |
| Unaccounted mileage (reserved ≠ sum of active reservations) | 0 | — | ≥ 1 (immediate stop) |
| Refund failure rate | 0% | < 5% | ≥ 5% |

### 2.4 Security

| Metric | Green | Yellow | Red (stop) |
|--------|-------|--------|------------|
| Authentication failures (401) per hour | < 50 | ≥ 50 | ≥ 200 |
| Authorization failures (403) per hour | < 20 | ≥ 20 | ≥ 100 |
| Rate limit triggers (429) per hour | < 10 | ≥ 10 | ≥ 50 |
| Risk BLOCK decisions per hour | < 5 | ≥ 5 | ≥ 20 |

### 2.5 Disputes

| Metric | Green | Yellow | Red (stop) |
|--------|-------|--------|------------|
| Dispute rate (% of trades) | < 5% | ≥ 5% | ≥ 15% |
| Unresolved disputes > 48h | 0 | 1–3 | ≥ 4 |
| Disputes resolved in buyer favor | < 30% | ≥ 30% | ≥ 60% (systemic seller problem) |

---

## 3. Stop Conditions (Automatic Rollback Triggers)

Any **single** condition below triggers an **immediate** halt of new traffic to the new platform. Existing in-flight trades continue processing.

| # | Condition | Action |
|---|-----------|--------|
| S1 | **Any wallet balance mismatch** detected by audit or consistency dashboard | Halt + engineering investigation |
| S2 | **Any duplicate settlement** detected | Halt + manual reconciliation |
| S3 | **API error rate ≥ 1%** sustained for 5 minutes | Halt + check logs |
| S4 | **Health endpoint returns unhealthy** for 2+ consecutive checks | Halt + check infrastructure |
| S5 | **3+ trades stuck** in non-terminal state beyond timeout window | Halt + check timeout jobs |
| S6 | **Ledger-balance divergence** on any wallet | Halt + freeze affected wallets |
| S7 | **Risk BLOCK rate > 20/hour** sustained for 15 minutes | Halt + investigate rule misconfiguration |
| S8 | **Payment success rate < 85%** over 30-minute window | Halt + check payment gateway |

---

## 4. Rollback Procedure

### 4.1 Traffic redirection (< 5 minutes)

1. Set migration rule: all operations → `LEGACY_PLATFORM`
   ```
   # In migration config or feature flag:
   MIGRATION_OVERRIDE=LEGACY_PLATFORM
   ```
2. Verify no new trades created on new platform
3. Existing in-flight trades continue to completion on new platform

### 4.2 In-flight trade handling

| Trade state | Action |
|-------------|--------|
| PENDING / IN_PAYMENT | Allow timeout to expire → CANCELLED_EXPIRED |
| IN_ESCROW | Allow completion or cancellation (no new disputes) |
| DISPUTED | Continue dispute resolution on new platform |
| COMPLETED / CANCELLED | No action — terminal |

### 4.3 Data reconciliation (post-rollback)

1. Run `GET /api/v1/admin/pilot/consistency` to identify mismatches
2. For each mismatch, create a correction memo via `AdminCorrectionDispatcher`
3. Reconcile wallet balances against legacy system via `CrossSystemConsistencyChecker`
4. Document findings in incident report

---

## 5. Monitoring Checklist

### Before launch (T-24h)

- [ ] `GET /api/v1/admin/pilot/status` returns `isHealthy: true`
- [ ] All 142 test suites pass
- [ ] PostgreSQL provisioned and migrated
- [ ] TLS termination verified
- [ ] `BETTER_AUTH_SECRET` set (not dev default)
- [ ] CORS origins configured for production frontend domain
- [ ] Rate limits configured for expected traffic
- [ ] Log aggregation pipeline verified (structured JSON → Elasticsearch/CloudWatch)
- [ ] Alert rules created for all Red thresholds above
- [ ] Rollback procedure rehearsed in staging

### During pilot (continuous)

- [ ] Check pilot status endpoint every 5 minutes (scheduled job or uptime monitor)
- [ ] Review audit logs daily for anomalies
- [ ] Review risk decision logs daily
- [ ] Check dispute queue daily
- [ ] Verify consistency dashboard shows no mismatches

### Phase gate review (before advancing)

- [ ] All metrics within Green for required duration
- [ ] No unresolved incidents from current phase
- [ ] User feedback reviewed (no systemic complaints)
- [ ] Engineering sign-off
- [ ] Product sign-off

---

## 6. Escalation Matrix

| Severity | Response time | Who | Action |
|----------|-------------|-----|--------|
| **Red (stop condition)** | Immediate | On-call engineer | Halt traffic, investigate, page engineering lead |
| **Yellow (investigate)** | 30 minutes | On-call engineer | Investigate, determine if approaching Red |
| **User-reported issue** | 2 hours | CS team → engineering | Triage, check admin panel, escalate if systemic |
| **Scheduled review** | Daily | Engineering lead | Review dashboard, metrics, decide phase gate |

---

## 7. Success Criteria (Pilot → GA)

The pilot is considered successful when ALL of the following hold for 14 consecutive days:

- [ ] Zero wallet balance mismatches
- [ ] Zero duplicate settlements
- [ ] Trade completion rate ≥ 90%
- [ ] API error rate < 0.1%
- [ ] P95 response time < 500ms
- [ ] Dispute rate < 5%
- [ ] Dispute resolution time < 48h average
- [ ] Zero data loss incidents
- [ ] User satisfaction (from beta feedback) ≥ 4/5

---

## Sign-off

| Role | Name | Phase | Date | Approved |
|------|------|-------|------|----------|
| Engineering Lead | | Canary launch | | ☐ |
| Engineering Lead | | Limited launch | | ☐ |
| Product Owner | | Expanded launch | | ☐ |
| Security Lead | | GA decision | | ☐ |
| Finance/Ops | | GA decision | | ☐ |
