# Remediation Tracker

**Generated:** 2026-04-02
**Source:** PILOT_READINESS_CHECKLIST.md
**Status:** 20 gaps identified, 6 pilot-blocking

---

## How to use this tracker

- **Status**: `OPEN` → `IN_PROGRESS` → `DONE` / `DEFERRED`
- **Pilot-blocking**: if `YES`, pilot cannot launch until resolved
- **Dependency**: other items that must be done first
- **Owner**: assign to a team member or `TBD`

---

## 🔴 CRITICAL — Pilot blockers

| ID | Gap | Severity | Pilot-blocking | Effort | Owner | Dependency | Status |
|----|-----|----------|---------------|--------|-------|------------|--------|
| GAP-01 | **Knex-backed repositories** — trade, wallet, payment repos are in-memory; data lost on restart | CRITICAL | **YES** | 3–5 days | TBD (backend) | GAP-02 (needs DB first) | OPEN |
| GAP-02 | **PostgreSQL deployment + schema migration** — no database provisioned; Better Auth tables not created | CRITICAL | **YES** | 1 day | TBD (devops) | — | OPEN |
| GAP-03 | **ESM build or tsx production deploy** — `tsc` build fails without `.js` extensions on 400+ imports; must either rewrite imports or deploy via `tsx` | CRITICAL | **YES** | 2 days (rewrite) or 0.5 day (tsx deploy) | TBD (backend) | — | OPEN |
| GAP-04 | **TLS termination** — app listens plain HTTP; session cookies require Secure flag | CRITICAL | **YES** | 0.5 day | TBD (devops) | — | OPEN |
| GAP-05 | **Production auth secret** — `BETTER_AUTH_SECRET` has a dev-only fallback in code | CRITICAL | **YES** | 0.5 hour | TBD (devops) | GAP-04 | OPEN |
| GAP-06 | **External payment gateway** — PG adapter is a stub; real money can't flow | CRITICAL | **NO** ¹ | 5–10 days | TBD (backend) | GAP-01 | OPEN |

> ¹ GAP-06 is not pilot-blocking if the pilot is **MILEAGE-only** (no external PG needed). Blocking if the pilot includes credit card / KakaoPay / Toss.

---

## 🟡 HIGH — Should fix for pilot

| ID | Gap | Severity | Pilot-blocking | Effort | Owner | Dependency | Status |
|----|-----|----------|---------------|--------|-------|------------|--------|
| GAP-07 | **SMTP email delivery** — password reset and email verification don't send | HIGH | NO ² | 1 day | TBD (backend) | — | OPEN |
| GAP-08 | **Webhook handler for external PG** — payment confirmation relies on polling | HIGH | NO | 2–3 days | TBD (backend) | GAP-06 | OPEN |
| GAP-09 | **Mount listing routes** — ListingController exists, no router registered | HIGH | NO ³ | 2 hours | TBD (backend) | — | OPEN |
| GAP-10 | **Mount dispute routes** — OpenDispute/ResolveDispute use cases exist, no HTTP routes | HIGH | NO ³ | 2 hours | TBD (backend) | — | OPEN |
| GAP-11 | **Input sanitization** — Zod validates structure, doesn't strip HTML/XSS | HIGH | NO | 1 day | TBD (backend) | — | OPEN |
| GAP-12 | **Per-user rate limiting** — current limiter is IP-only | HIGH | NO | 0.5 day | TBD (backend) | — | OPEN |

> ² GAP-07 becomes pilot-blocking if users must verify email before trading.
> ³ GAP-09/10 become pilot-blocking if the pilot includes listing creation or dispute flows.

---

## 🟢 LOW — Post-pilot

| ID | Gap | Severity | Pilot-blocking | Effort | Owner | Dependency | Status |
|----|-----|----------|---------------|--------|-------|------------|--------|
| GAP-13 | **Real notification senders** — SMS/email dispatch is stub | LOW | NO | 3 days | TBD (backend) | GAP-07 (SMTP) | OPEN |
| GAP-14 | **OAuth providers** — Kakao, Naver, Google login | LOW | NO | 1 day per provider | TBD (backend) | — | OPEN |
| GAP-15 | **Admin UI** — all admin ops are API-only | LOW | NO | 2–4 weeks | TBD (frontend) | — | OPEN |
| GAP-16 | **Elasticsearch listing search** — in-memory scan | LOW | NO | 1–2 weeks | TBD (backend) | GAP-01 | OPEN |
| GAP-17 | **Kafka event streaming** — InProcessEventBus, events lost on crash | LOW | NO | 1–2 weeks | TBD (backend) | GAP-01 | OPEN |
| GAP-18 | **Read model query service implementation** — interface exists, no concrete | LOW | NO | 3 days | TBD (backend) | GAP-01, GAP-16 | OPEN |
| GAP-19 | **Account listing routes** — AccountListing domain exists, no HTTP routes | LOW | NO | 2 hours | TBD (backend) | GAP-09 | OPEN |
| GAP-20 | **Correction job processor** — actions are QUEUED but nothing dequeues | LOW | NO | 3 days | TBD (backend) | GAP-17 | OPEN |

---

## Dependency Graph

```
GAP-02 (PostgreSQL)
  ├── GAP-01 (Knex repos)
  │     ├── GAP-06 (External PG)
  │     │     └── GAP-08 (Webhooks)
  │     ├── GAP-16 (Elasticsearch)
  │     ├── GAP-17 (Kafka)
  │     │     └── GAP-20 (Job processor)
  │     └── GAP-18 (Read model impl)
  └── GAP-05 (Auth secret — needs prod env)

GAP-04 (TLS)
  └── GAP-05 (Auth secret)

GAP-07 (SMTP)
  └── GAP-13 (Notification senders)

GAP-09 (Listing routes)
  └── GAP-19 (Account listing routes)

No dependencies:
  GAP-03 (ESM build)
  GAP-10 (Dispute routes)
  GAP-11 (Input sanitization)
  GAP-12 (Per-user rate limit)
  GAP-14 (OAuth)
  GAP-15 (Admin UI)
```

---

## Recommended Sprint Plan

### Sprint 1 (Week 1) — Unblock pilot
| Priority | Items | Owner |
|----------|-------|-------|
| P0 | GAP-02: Provision PostgreSQL, run migrations | DevOps |
| P0 | GAP-01: Implement Knex repos (trade, wallet, payment) | Backend |
| P0 | GAP-03: Decide tsx-in-prod vs ESM rewrite; execute | Backend |
| P0 | GAP-04: Configure nginx + TLS | DevOps |
| P0 | GAP-05: Set production secrets | DevOps |

### Sprint 2 (Week 2) — Complete pilot surface
| Priority | Items | Owner |
|----------|-------|-------|
| P1 | GAP-09: Mount listing routes | Backend |
| P1 | GAP-10: Mount dispute routes | Backend |
| P1 | GAP-07: Configure SMTP | Backend |
| P1 | GAP-11: Input sanitization | Backend |
| P1 | GAP-12: Per-user rate limiter | Backend |

### Sprint 3+ — Scale & polish
| Priority | Items | Owner |
|----------|-------|-------|
| P2 | GAP-06: External PG integration | Backend |
| P2 | GAP-08: Webhook handler | Backend |
| P2 | GAP-13–20: Post-pilot items | Team |

---

## Sign-off

| Role | Name | Date | Approved |
|------|------|------|----------|
| Engineering Lead | | | ☐ |
| DevOps Lead | | | ☐ |
| Product Owner | | | ☐ |
| Security Review | | | ☐ |
