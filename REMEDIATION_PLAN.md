# Remediation Plan — Critical + High Gaps

**Generated:** 2026-04-02
**Goal:** Unblock limited production pilot in 2 sprints

---

## Execution order (risk × dependency sorted)

The order below is strict — each item unblocks the ones after it. Items at the same tier can be parallelized.

---

### Tier 0 — Foundation (Day 1–2, parallel tracks)

These have zero dependencies and unblock everything else.

| Order | ID | Gap | Risk if skipped | Steps | Estimate |
|-------|-----|-----|-----------------|-------|----------|
| **0A** | GAP-02 | PostgreSQL deployment + migrations | **Cannot store any data** | 1. Provision PostgreSQL instance (RDS / local Docker) <br> 2. Create databases: `itemmania_trade`, `itemmania_wallet`, `itemmania_payment` <br> 3. Create schemas: `trade`, `wallet`, `payment`, `auth` <br> 4. Run `npx @better-auth/cli migrate` for auth tables <br> 5. Run Knex migration scripts (to be written in GAP-01) <br> 6. Verify connectivity from app via `DatabaseRegistry.healthCheck()` | 1 day (devops) |
| **0B** | GAP-03 | ESM build / tsx deploy | **Cannot deploy to production** | **Option A (recommended for speed):** Deploy using `tsx src/main.ts` in production — already proven to work. Add `NODE_ENV=production tsx src/main.ts` to Dockerfile. <br> **Option B (correct long-term):** Run automated script to add `.js` extensions to all ~400 import statements, then `tsc --project tsconfig.build.json` produces clean ESM output. <br> Either option: verify `npm run dev` and `npm test` pass after. | 0.5 day (option A) or 2 days (option B) |
| **0C** | GAP-04 | TLS termination | **Session cookies sent in cleartext; MITM attack** | 1. Configure nginx or AWS ALB as reverse proxy <br> 2. Obtain TLS cert (Let's Encrypt or ACM) <br> 3. Set `proxy_pass http://localhost:3000` <br> 4. Add `trust proxy` to Express: `expressApp.set('trust proxy', 1)` <br> 5. Verify `Secure` flag on Better Auth session cookies | 0.5 day (devops) |

---

### Tier 1 — Data persistence (Day 2–5, blocks on Tier 0A)

| Order | ID | Gap | Risk if skipped | Steps | Estimate |
|-------|-----|-----|-----------------|-------|----------|
| **1A** | GAP-01 | Knex-backed repositories | **All data lost on restart** | For each domain (trade, wallet, payment): <br> 1. Create Knex migration file (CREATE TABLE matching snapshot interface) <br> 2. Implement `KnexTradeRepository` following `ITradeRepository` contract <br> 3. Map `TradeSnapshot ↔ DB row` (handle Date, enum, JSON columns) <br> 4. Implement optimistic concurrency: `UPDATE ... WHERE version = ?` <br> 5. Write integration tests against real PostgreSQL <br> 6. Create `KnexContainer` that wires Knex repos instead of InMemory <br> 7. Switch `createApp()` default from `InMemoryContainer` to `KnexContainer` <br><br> **Tables needed:** <br> `trades` (id, buyer_id, seller_id, type, state, version, ...) <br> `trade_state_history` (id, trade_id, from_state, to_state, ...) <br> `wallets` (id, user_id, currency, status, available_balance, reserved_balance, version, ...) <br> `wallet_ledger` (id, wallet_id, type, amount, ...) <br> `wallet_reservations` (id, wallet_id, amount, status, ...) <br> `payment_requests` (id, trade_id, payer_id, status, ...) <br> `payment_transactions` (id, payment_request_id, channel, status, ...) <br> `payment_idempotency` (key, payment_request_id, ...) | 3–5 days (backend) |
| **1B** | GAP-05 | Production auth secret | **Sessions can be forged** | 1. Generate: `openssl rand -hex 32` <br> 2. Set `BETTER_AUTH_SECRET` in production env (never commit to code) <br> 3. Remove dev fallback from `auth.ts` (or make it throw in production) <br> 4. Verify session creation works with new secret | 0.5 hour (devops) |

---

### Tier 2 — API surface (Day 5–7, blocks on Tier 1A for full integration)

| Order | ID | Gap | Risk if skipped | Steps | Estimate |
|-------|-----|-----|-----------------|-------|----------|
| **2A** | GAP-09 | Listing routes | **Cannot create/search listings via API** | 1. Create `src/domains/listing/infrastructure/http/listing.router.ts` <br> 2. Register routes: `POST /` (create), `GET /:id`, `GET /search` <br> 3. Add `authGuard` to write routes <br> 4. Mount in `router.ts`: `router.use('/api/v1/listings', ...)` <br> 5. Write e2e test | 2 hours |
| **2B** | GAP-10 | Dispute routes | **Cannot open/resolve disputes via API** | 1. Create `src/domains/dispute/infrastructure/http/dispute.router.ts` <br> 2. Register routes: `POST /` (open), `GET /:id`, `POST /:id/resolve` <br> 3. Add `authGuard`; add `roleGuard` for resolve <br> 4. Mount in `router.ts`: `router.use('/api/v1/disputes', ...)` <br> 5. Write e2e test | 2 hours |
| **2C** | GAP-11 | Input sanitization | **Stored XSS if values rendered in frontend** | 1. Create `sanitize(value: string): string` utility in `shared/` <br> 2. Strip HTML tags, escape `<>&"'` characters <br> 3. Apply in Zod schemas via `.transform(sanitize)` on all free-text fields: title, description, reason, content, memo <br> 4. Add tests for common XSS payloads | 1 day |
| **2D** | GAP-12 | Per-user rate limiting | **Authenticated users can abuse API without IP-level throttle** | 1. Add a second `rateLimit()` instance keyed by `RequestContext.getUserId()` <br> 2. Apply to write routes (`POST /api/v1/*`) — higher limit than IP (e.g. 200/15min) <br> 3. Skip for unauthenticated requests (IP limiter still covers those) | 0.5 day |

---

### Tier 3 — User experience (Day 7–10, no hard blockers)

| Order | ID | Gap | Risk if skipped | Steps | Estimate |
|-------|-----|-----|-----------------|-------|----------|
| **3A** | GAP-07 | SMTP email delivery | **Users cannot reset passwords or verify email** | 1. Choose provider (SES, SendGrid, Mailgun, or self-hosted SMTP) <br> 2. Configure Better Auth `emailAndPassword.sendResetPassword` and `sendVerificationEmail` hooks <br> 3. Add env variables: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` <br> 4. Test with a real mailbox | 1 day |
| **3B** | GAP-06 | External payment gateway | **Cannot process credit card / KakaoPay / Toss** | 1. Choose initial provider (Toss recommended for Korean market) <br> 2. Implement `TossPaymentGateway` implementing `IPaymentGateway` <br> 3. Register in `PaymentGatewayResolver` alongside existing `MileagePaymentGateway` <br> 4. Implement charge, confirm, cancel, refund flows <br> 5. Handle async confirmation via webhooks (GAP-08) <br> 6. Integration test against Toss sandbox | 5–10 days |
| **3C** | GAP-08 | Webhook handler | **External PG payment confirmation stuck** | 1. Create `POST /api/v1/webhooks/toss` endpoint <br> 2. Verify webhook signature (HMAC) <br> 3. Map Toss callback to `recordSuccess()` / `recordFailure()` on PaymentRequest <br> 4. Idempotent processing (ignore duplicate callbacks) <br> 5. No `authGuard` — webhook uses signature verification instead | 2–3 days |

---

## Parallel execution matrix

```
Day 1    Day 2    Day 3    Day 4    Day 5    Day 6    Day 7    Day 8    Day 9    Day 10
─────    ─────    ─────    ─────    ─────    ─────    ─────    ─────    ─────    ──────

DevOps:  [GAP-02 PostgreSQL]  [GAP-04 TLS]  [GAP-05 Secret]
         ==================   ===========    =====

Backend: [GAP-03 ESM]  [─────── GAP-01 Knex repos ───────]  [GAP-09] [GAP-11 Sanitize]  [── GAP-06 PG ──→
         ===========   ================================       [GAP-10] ===============     ===============→
                                                              [GAP-12]
                                                              ========

Backend2:                                                     [GAP-07 SMTP]
                                                              ===========
```

**Pilot launch:** end of Day 7 (MILEAGE-only, with listings + disputes mounted)
**Full payment launch:** end of Day 10+ (after GAP-06 + GAP-08)

---

## Risk matrix

| Risk | If not mitigated | Mitigation |
|------|-----------------|------------|
| Data loss | All trades/wallets gone on restart | GAP-01: Knex repos (highest priority) |
| Session forgery | Attacker impersonates any user | GAP-05: production secret (15 minutes of work) |
| Man-in-the-middle | Credentials stolen in transit | GAP-04: TLS termination |
| Deploy failure | Cannot start app in production | GAP-03: tsx deploy or ESM rewrite |
| XSS | Malicious script stored in listing titles | GAP-11: input sanitization |
| Abuse | Single user floods API | GAP-12: per-user rate limiter |
| User lockout | Cannot reset password | GAP-07: SMTP configuration |
| Payment stuck | External PG never confirms | GAP-08: webhook handler |

---

## Definition of done (per gap)

- [ ] Implementation complete
- [ ] Tests pass (unit + integration where applicable)
- [ ] Code reviewed by at least 1 other engineer
- [ ] Documentation updated (API_DOCS.md, .env.example)
- [ ] Deployed to staging and smoke-tested
- [ ] REMEDIATION_TRACKER.md status updated to `DONE`
