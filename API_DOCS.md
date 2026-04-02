# Itemmania Backend — API & Data Documentation

> **Version:** Phase 1+2 · **Runtime:** Node.js ≥ 20, Express 4, TypeScript 5
> **Architecture:** Clean Architecture + DDD Modular Monolith
> **Database:** PostgreSQL (Knex query builder) — Phase 1 uses in-memory repositories

---

## Table of Contents

1. [Conventions](#conventions)
2. [Health Endpoints](#1-health--system)
3. [Trade Endpoints](#2-trade-domain)
4. [Wallet Endpoints](#3-wallet-domain)
5. [Buy Request (Cross-Domain)](#4-cross-domain-buy-request)
6. [Payment Processing (Cross-Domain)](#5-cross-domain-payment-processing)
7. [Admin Read Endpoints](#6-admin-read-endpoints)
8. [Enum Reference](#enum-reference)
9. [Data Model & Entity Relationships](#data-model--entity-relationships)

---

## Conventions

### Response Envelope

Every endpoint returns a standardized `ApiResponse<T>`:

```jsonc
// Success
{
  "success": true,
  "data": { /* T */ },
  "meta": { "page": 1, "pageSize": 20, "total": 55, "totalPages": 3 }  // optional, paginated endpoints only
}

// Error
{
  "success": false,
  "data": null,
  "error": {
    "code": "VALIDATION_ERROR",         // SCREAMING_SNAKE_CASE machine-readable code
    "message": "Human-readable message",
    "details": { "field": ["reason"] }  // optional, validation errors only
  }
}
```

### Common Error Codes

| HTTP | Code | Meaning |
|------|------|---------|
| 400 | `VALIDATION_ERROR` | Malformed request body or invalid parameters |
| 401 | `UNAUTHORIZED` | Missing or invalid authentication (Phase 2) |
| 402 | `PAYMENT_CHARGE_FAILED` | Payment gateway returned failure |
| 403 | `FORBIDDEN` / `RISK_BLOCKED` | Access denied or risk policy blocked |
| 404 | `NOT_FOUND` | Resource does not exist |
| 409 | `CONFLICT` / `CONCURRENCY_CONFLICT` | State conflict or optimistic lock failure |
| 422 | `DOMAIN_INVARIANT_VIOLATED` / `INVALID_STATE_TRANSITION` | Business rule violation |
| 429 | `RATE_LIMIT_EXCEEDED` | Too many requests (includes `Retry-After` header) |
| 500 | (generic) | Internal server error — stack traces never exposed |
| 503 | `FEATURE_DISABLED` | Feature flag is off |

### Request Tracking

| Header | Direction | Description |
|--------|-----------|-------------|
| `X-Correlation-ID` | Request → Response | Client-supplied or auto-generated; propagated to domain events |
| `X-Request-ID` | Response only | Unique per-request identifier for log correlation |

### Authentication

> **Phase 1:** All endpoints are unauthenticated. `buyerId`/`sellerId` are supplied in request bodies.
> **Phase 2:** JWT Bearer token middleware will extract `userId` and enforce ownership/RBAC.

---

## 1. Health / System

### `GET /health` — Liveness Probe

Always returns `200` while the process is alive.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "status": "ok",
    "version": "1.0.0",
    "uptime": 3600,
    "timestamp": "2024-01-15T10:00:00.000Z",
    "components": {}
  }
}
```

---

### `GET /health/ready` — Readiness Probe

Returns `200` when all components are healthy, `503` if any are unavailable.

**Components checked:** `db.trade`, `db.wallet`, `db.payment`

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "status": "ok",
    "version": "1.0.0",
    "uptime": 3600,
    "timestamp": "2024-01-15T10:00:00.000Z",
    "components": {
      "db.trade": { "status": "ok" },
      "db.wallet": { "status": "ok" },
      "db.payment": { "status": "ok" }
    }
  }
}
```

**Response `503`:**
```json
{
  "success": true,
  "data": {
    "status": "unavailable",
    "version": "1.0.0",
    "uptime": 3600,
    "timestamp": "2024-01-15T10:00:00.000Z",
    "components": {
      "db.trade": { "status": "ok" },
      "db.wallet": { "status": "unavailable", "detail": "connection refused" },
      "db.payment": { "status": "ok" }
    }
  }
}
```

---

## 2. Trade Domain

### `POST /api/v1/trades` — Create Trade

Creates a new trade between a buyer and seller.

**Request Body:**

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `buyerId` | string | Yes | 1–128 chars |
| `sellerId` | string | Yes | 1–128 chars, must differ from `buyerId` |
| `tradeType` | string | Yes | Enum: `ITEM_FOR_CASH`, `ITEM_FOR_ITEM`, `MIXED` |

**Response `201`:**
```json
{
  "success": true,
  "data": {
    "tradeId": "550e8400-e29b-41d4-a716-446655440000",
    "state": "PENDING",
    "tradeType": "ITEM_FOR_CASH",
    "buyerId": "usr_abc",
    "sellerId": "usr_xyz",
    "createdAt": "2024-01-15T10:00:00.000Z"
  }
}
```

**Errors:** `400` validation, `409` active trade already exists for buyer-seller pair.

---

### `GET /api/v1/trades/:id` — Get Trade

Fetches a single trade by ID.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `id` | string | UUID v4 |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "tradeId": "550e8400-e29b-41d4-a716-446655440000",
    "state": "IN_ESCROW",
    "isTerminal": false,
    "tradeType": "ITEM_FOR_CASH",
    "buyerId": "usr_abc",
    "sellerId": "usr_xyz",
    "createdAt": "2024-01-15T10:00:00.000Z",
    "updatedAt": "2024-01-15T10:05:00.000Z"
  }
}
```

**Errors:** `400` invalid UUID, `404` trade not found.

---

### `POST /api/v1/trades/:tradeId/complete` — Complete Trade

Settles the wallet reservation and moves trade to `COMPLETED`.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `tradeId` | string | UUID v4 |

**Request Body:**

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `reservationId` | string | Yes | UUID v4 |
| `walletId` | string | Yes | UUID v4 |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "trade": {
      "tradeId": "550e8400-...",
      "state": "COMPLETED",
      "buyerId": "usr_buyer",
      "sellerId": "usr_seller",
      "completedAt": "2024-01-15T10:10:00.000Z"
    },
    "settlement": {
      "walletId": "wlt_...",
      "reservationId": "res_...",
      "status": "SETTLED",
      "settledAmount": 50000,
      "currency": "KRW",
      "availableBalanceAfter": 150000,
      "reservedBalanceAfter": 0,
      "settledAt": "2024-01-15T10:10:00.001Z"
    }
  }
}
```

**Errors:** `400` validation, `404` not found, `409` trade not in `IN_ESCROW` state, `422` settlement failed.

---

### `POST /api/v1/trades/:tradeId/cancel` — Cancel Trade

Cancels a trade with best-effort refund.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `tradeId` | string | UUID v4 |

**Request Body:**

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `reason` | string | Yes | 1–500 chars |
| `walletId` | string | Conditional | UUID v4; required if `reservationId` is provided |
| `reservationId` | string | Conditional | UUID v4; required if `walletId` is provided |

> Both `walletId` and `reservationId` must be provided together or both omitted.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "trade": {
      "tradeId": "550e8400-...",
      "state": "CANCELLED",
      "cancelledFromState": "IN_ESCROW",
      "reason": "Buyer requested cancellation",
      "buyerId": "usr_buyer",
      "sellerId": "usr_seller",
      "cancelledAt": "2024-01-15T10:15:00.000Z"
    },
    "refundOutcome": { "status": "REFUNDED", "method": "MILEAGE", "amount": 50000, "currency": "KRW" }
  }
}
```

**Refund Outcome Variants:**

| Status | When |
|--------|------|
| `NO_PAYMENT` | No payment record exists for this trade |
| `REFUNDED` | Funds returned to wallet; includes `method`, `amount`, `currency`, `reference` |
| `PROVIDER_PENDING` | Refund submitted to external PG (async, Phase 2) |
| `SKIPPED` | `walletId`/`reservationId` not provided; includes `reason` |

**Errors:** `400` validation, `404` not found, `409` trade in terminal state (`COMPLETED`/`CANCELLED`).

---

## 3. Wallet Domain

### `GET /api/v1/wallets/:walletId/balance` — Get Wallet Balance

Fetches current balance of a wallet.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `walletId` | string | UUID v4 |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "walletId": "550e8400-...",
    "userId": "usr_abc",
    "currency": "KRW",
    "status": "ACTIVE",
    "availableBalance": 40000,
    "reservedBalance": 10000,
    "totalBalance": 50000,
    "createdAt": "2024-01-15T10:00:00.000Z",
    "updatedAt": "2024-01-15T10:05:00.000Z"
  }
}
```

> `totalBalance` = `availableBalance` + `reservedBalance`

**Errors:** `400` invalid UUID, `404` wallet not found.

---

## 4. Cross-Domain: Buy Request

### `POST /api/v1/buy-requests` — Initiate Buy Request

Atomically creates a Trade (`IN_PAYMENT`) + PaymentRequest (`PENDING`) with idempotency protection and risk evaluation.

**Request Body:**

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `buyerId` | string | Yes | 1–128 chars |
| `sellerId` | string | Yes | 1–128 chars, ≠ `buyerId` |
| `tradeType` | string | Yes | Enum: `ITEM_FOR_CASH`, `ITEM_FOR_ITEM`, `MIXED` |
| `amount` | integer | Yes | Positive integer (smallest currency unit) |
| `currency` | string | Yes | 3-letter ISO 4217 code, uppercase |
| `paymentMethod` | string | Yes | Enum: `MILEAGE`, `EXTERNAL_PG` |
| `idempotencyKey` | string | Yes | 1–255 chars, no leading/trailing whitespace |

**Response `201` (new) / `200` (idempotency replay):**
```json
{
  "success": true,
  "data": {
    "trade": {
      "tradeId": "550e8400-...",
      "state": "IN_PAYMENT",
      "tradeType": "ITEM_FOR_CASH",
      "buyerId": "usr_buyer",
      "sellerId": "usr_seller",
      "createdAt": "2024-01-15T10:00:00.000Z",
      "updatedAt": "2024-01-15T10:00:01.000Z"
    },
    "payment": {
      "paymentId": "pay_...",
      "status": "PENDING",
      "paymentMethod": "MILEAGE",
      "amount": 50000,
      "currency": "KRW",
      "createdAt": "2024-01-15T10:00:00.000Z"
    },
    "risk": {
      "decisionId": "risk_...",
      "decisionType": "ALLOW",
      "flagReason": null
    }
  }
}
```

**Risk Decisions:**

| Decision | Effect |
|----------|--------|
| `ALLOW` | Passed cleanly; trade created |
| `FLAG` | Flagged but permitted; `flagReason` set, enhanced monitoring |
| `BLOCK` | Rejected; returns `403`, no aggregates created |

**Errors:** `400` validation, `403` risk blocked, `409` active trade pair exists or in-flight idempotency key collision.

---

## 5. Cross-Domain: Payment Processing

### `POST /api/v1/payments/:paymentRequestId/process` — Process Payment

Reserves wallet funds (MILEAGE) or charges gateway (EXTERNAL_PG), then moves trade to `IN_ESCROW`.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `paymentRequestId` | string | UUID v4 |

**Request Body:**

| Field | Type | Required | Constraints |
|-------|------|----------|-------------|
| `walletId` | string | Conditional | UUID v4; required for `MILEAGE`, omit for `EXTERNAL_PG` |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "payment": {
      "paymentId": "pay_...",
      "status": "SUCCEEDED",
      "paymentMethod": "MILEAGE",
      "amount": 50000,
      "currency": "KRW",
      "attemptCount": 1,
      "transaction": {
        "transactionId": "txn_...",
        "channel": "MILEAGE",
        "status": "SUCCEEDED",
        "pgReference": null,
        "createdAt": "2024-01-15T10:00:00.000Z",
        "succeededAt": "2024-01-15T10:00:01.000Z"
      },
      "createdAt": "2024-01-15T10:00:00.000Z",
      "updatedAt": "2024-01-15T10:00:01.000Z"
    },
    "trade": {
      "tradeId": "550e8400-...",
      "state": "IN_ESCROW",
      "buyerId": "usr_buyer",
      "sellerId": "usr_seller"
    },
    "wallet": {
      "walletId": "wlt_...",
      "reservationId": "res_...",
      "status": "ACTIVE",
      "reservedAmount": 50000,
      "currency": "KRW",
      "availableBalanceAfter": 150000,
      "reservedBalanceAfter": 50000,
      "reservedAt": "2024-01-15T10:00:01.000Z",
      "expiresAt": null
    }
  }
}
```

> The `wallet` field is present for `MILEAGE` only; absent for `EXTERNAL_PG`.

**Errors:** `400` validation, `404` payment not found, `409` payment/trade not in correct state, `402` charge failed, `422` wallet reservation failed.

---

## 6. Admin Read Endpoints

> All admin endpoints are unauthenticated in Phase 1. Phase 2 will add `adminAuthMiddleware()` with role-based access control.

### `GET /api/v1/admin/trades/:tradeId` — Admin Trade Detail

Returns trade details with reconstructed state history.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "tradeId": "550e8400-...",
    "tradeType": "ITEM_FOR_CASH",
    "buyerId": "usr_abc",
    "sellerId": "usr_xyz",
    "state": "IN_ESCROW",
    "isTerminal": false,
    "suspendedFromState": null,
    "stateHistory": [
      { "state": "PENDING", "enteredAt": "2024-01-15T10:00:00.000Z" },
      { "state": "IN_PAYMENT", "enteredAt": "2024-01-15T10:00:01.000Z" },
      { "state": "IN_ESCROW", "enteredAt": "2024-01-15T10:00:02.000Z" }
    ],
    "createdAt": "2024-01-15T10:00:00.000Z",
    "updatedAt": "2024-01-15T10:00:02.000Z"
  }
}
```

---

### `GET /api/v1/admin/payments/:paymentRequestId` — Admin Payment Detail

Returns payment details with full transaction history.

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "paymentId": "pay_...",
    "tradeId": "550e8400-...",
    "payerId": "usr_buyer",
    "amount": 50000,
    "currency": "KRW",
    "paymentMethod": "MILEAGE",
    "status": "SUCCEEDED",
    "isTerminal": true,
    "failureReason": null,
    "attemptCount": 1,
    "currentTransactionId": null,
    "transactions": [
      {
        "transactionId": "txn_...",
        "channel": "MILEAGE",
        "amount": 50000,
        "currency": "KRW",
        "status": "SUCCEEDED",
        "pgReference": null,
        "failureReason": null,
        "createdAt": "2024-01-15T10:00:00.000Z",
        "submittedAt": "2024-01-15T10:00:00.000Z",
        "succeededAt": "2024-01-15T10:00:01.000Z",
        "failedAt": null,
        "cancelledAt": null
      }
    ],
    "createdAt": "2024-01-15T10:00:00.000Z",
    "updatedAt": "2024-01-15T10:00:01.000Z"
  }
}
```

---

### `GET /api/v1/admin/wallets/users/:userId` — Admin Wallet Audit

Returns wallet balance, ledger entries, and active reservations.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `userId` | string | Min 1 char |

**Query Parameters:**

| Param | Type | Required | Constraints |
|-------|------|----------|-------------|
| `currency` | string | Yes | 1–10 chars (ISO 4217) |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "walletId": "wlt_...",
    "userId": "usr_abc",
    "currency": "KRW",
    "status": "ACTIVE",
    "availableBalance": 150000,
    "reservedBalance": 50000,
    "totalBalance": 200000,
    "activeReservationCount": 1,
    "ledgerEntries": [
      {
        "entryId": "entry_...",
        "type": "RESERVATION_HELD",
        "amount": 50000,
        "currency": "KRW",
        "availableBalanceAfter": 150000,
        "reservedBalanceAfter": 50000,
        "referenceId": "pay_...",
        "referenceType": "payment",
        "correlationId": "corr_...",
        "recordedAt": "2024-01-15T10:00:01.000Z"
      }
    ],
    "reservations": [
      {
        "reservationId": "res_...",
        "status": "ACTIVE",
        "amount": 50000,
        "currency": "KRW",
        "referenceId": "pay_...",
        "referenceType": "payment",
        "expiresAt": null,
        "reservedAt": "2024-01-15T10:00:01.000Z",
        "settledAt": null,
        "releasedAt": null,
        "expiredAt": null
      }
    ],
    "createdAt": "2024-01-15T10:00:00.000Z",
    "updatedAt": "2024-01-15T10:00:01.000Z"
  }
}
```

---

### `GET /api/v1/admin/reservations/:referenceId` — Admin Reservation Lookup

Cross-wallet scan for all reservations matching a reference ID.

**Path Parameters:**

| Param | Type | Constraints |
|-------|------|-------------|
| `referenceId` | string | Min 1 char |

**Response `200`:**
```json
{
  "success": true,
  "data": {
    "referenceId": "pay_...",
    "total": 1,
    "reservations": [
      {
        "reservationId": "res_...",
        "walletId": "wlt_...",
        "status": "ACTIVE",
        "amount": 50000,
        "currency": "KRW",
        "referenceType": "payment",
        "expiresAt": null,
        "reservedAt": "2024-01-15T10:00:01.000Z"
      }
    ]
  }
}
```

> Empty result (`total: 0`) is valid, not a 404 — the trade may have used external PG only.

---

## Enum Reference

### TradeState

```
PENDING ──→ IN_PAYMENT ──→ IN_ESCROW ──→ COMPLETED (terminal)
                │                │
                ↓                ├──→ WAITING_SELLER ──→ COMPLETED
           PAYMENT_FAILED       │
                │                ├──→ DISPUTED
                ↓                │
           CANCELLED (terminal)  ├──→ SUSPENDED ──→ (resumes to prior state)
                                 │
                                 ↓
                            CANCELLED (terminal)
                            CANCELLED_EXPIRED (terminal)
```

| Value | Terminal | Description |
|-------|----------|-------------|
| `PENDING` | No | Initial state after creation |
| `IN_PAYMENT` | No | Payment initiated, awaiting processing |
| `PAYMENT_FAILED` | No | Payment attempt failed, retryable |
| `IN_ESCROW` | No | Payment succeeded, funds held |
| `WAITING_SELLER` | No | Awaiting seller confirmation |
| `COMPLETED` | Yes | Trade settled successfully |
| `CANCELLED` | Yes | Cancelled by participant |
| `CANCELLED_EXPIRED` | Yes | Cancelled due to expiration |
| `DISPUTED` | No | Under dispute review |
| `SUSPENDED` | No | Temporarily frozen (risk/admin) |

### TradeType

| Value | Description |
|-------|-------------|
| `ITEM_FOR_CASH` | Buyer pays cash; seller provides item |
| `ITEM_FOR_ITEM` | Both parties exchange items |
| `MIXED` | Items plus cash top-up |

### PaymentMethod

| Value | Phase 1 Status | Description |
|-------|----------------|-------------|
| `MILEAGE` | Fully supported | Deduct from buyer's mileage wallet |
| `EXTERNAL_PG` | Stub (always succeeds) | External payment gateway |
| `MILEAGE_AND_PG` | Blocked | Split payment (Phase 2 only) |

### PaymentStatus

| Value | Terminal | Description |
|-------|----------|-------------|
| `PENDING` | No | Awaiting processing |
| `PROCESSING` | No | Charge in-flight |
| `SUCCEEDED` | Yes | Charge completed |
| `FAILED` | No | Charge failed (retryable via `beginAttempt()`) |
| `CANCELLED` | Yes | Payment voided |

### PaymentTransactionStatus

| Value | Description |
|-------|-------------|
| `PENDING` | Transaction created, not yet submitted |
| `SUBMITTED` | Submitted to gateway (EXTERNAL_PG only) |
| `SUCCEEDED` | Charge successful |
| `FAILED` | Charge failed |
| `CANCELLED` | Transaction voided |

### WalletStatus

| Value | Behavior |
|-------|----------|
| `ACTIVE` | All operations permitted |
| `FROZEN` | Debits/reservations blocked; credits still accepted |
| `CLOSED` | All operations blocked (terminal) |

### ReservationStatus

| Value | Terminal | Description |
|-------|----------|-------------|
| `ACTIVE` | No | Funds held |
| `SETTLED` | Yes | Funds disbursed to seller |
| `RELEASED` | Yes | Funds returned to buyer |
| `EXPIRED` | Yes | Expiry timer reached |

### LedgerEntryType

| Value | Description |
|-------|-------------|
| `CREDIT` | Deposit into wallet |
| `DEBIT` | Withdrawal from wallet |
| `RESERVATION_CREATED` | Funds moved from available to reserved |
| `RESERVATION_SETTLED` | Reserved funds deducted (settled) |
| `RESERVATION_RELEASED` | Reserved funds returned to available |

### RiskDecisionType

| Value | Effect |
|-------|--------|
| `ALLOW` | Passed evaluation; operation proceeds |
| `FLAG` | Flagged concern; operation proceeds with monitoring |
| `BLOCK` | Rejected; returns HTTP 403 |

### DisputeState

| Value | Terminal | Description |
|-------|----------|-------------|
| `RAISED` | No | Initial state |
| `UNDER_REVIEW` | No | Assigned to reviewer |
| `EVIDENCE_REQUESTED` | No | Additional evidence needed |
| `RESOLVED_BUYER` | Yes | Resolved in buyer's favor |
| `RESOLVED_SELLER` | Yes | Resolved in seller's favor |
| `CANCELLED` | Yes | Dispute cancelled |

### DisputeReason

| Value | Description |
|-------|-------------|
| `ITEM_NOT_DELIVERED` | Seller did not deliver the item |
| `ITEM_NOT_AS_DESCRIBED` | Item differs from listing description |
| `ACCOUNT_ACCESS_ISSUE` | Cannot access purchased game account |
| `UNAUTHORIZED_TRANSACTION` | Transaction not authorized by account holder |
| `OTHER` | Other reason (free-text description) |

### ListingStatus

| Value | Description |
|-------|-------------|
| `DRAFT` | Not yet published |
| `ACTIVE` | Visible and purchasable |
| `SOLD_OUT` | Quantity reached zero |
| `SUSPENDED` | Temporarily hidden (risk/admin) |
| `CLOSED` | Permanently delisted |

### ProductType

| Value | Description |
|-------|-------------|
| `GAME_ITEM` | In-game item |
| `GAME_ACCOUNT` | Full game account |
| `GAME_CURRENCY` | In-game currency |
| `VOUCHER` | Gift card or voucher code |

---

## Data Model & Entity Relationships

### Entity Relationship Diagram (Text)

```
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              LISTING DOMAIN                                     │
│                                                                                 │
│  ┌──────────────┐       1:1 (composition)      ┌────────────────────┐           │
│  │   Listing    │──────────────────────────────→│  AccountListing    │           │
│  │  (Aggregate) │  AccountListing.listingId     │   (Aggregate)      │           │
│  └──────┬───────┘                               └────────────────────┘           │
│         │ creates                                                                │
└─────────┼───────────────────────────────────────────────────────────────────────┘
          │ (application layer)
          ↓
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              TRADE DOMAIN                                       │
│                                                                                 │
│  ┌──────────────┐          1:N             ┌──────────────────┐                 │
│  │    Trade     │─────────────────────────→│  TradeMessage     │                │
│  │  (Aggregate) │  TradeMessage.tradeId    │   (Entity)        │                │
│  └──────┬───────┘                          └──────────────────┘                 │
│         │                                                                        │
└─────────┼───────────────────────────────────────────────────────────────────────┘
          │ PaymentRequest.tradeId          Dispute.tradeId
          ↓                                         ↓
┌──────────────────────────┐          ┌──────────────────────────┐
│     PAYMENT DOMAIN       │          │     DISPUTE DOMAIN       │
│                          │          │                          │
│  ┌──────────────────┐    │          │  ┌──────────────────┐    │
│  │ PaymentRequest   │    │          │  │    Dispute       │    │
│  │   (Aggregate)    │    │          │  │   (Aggregate)    │    │
│  │                  │    │          │  │                  │    │
│  │  ┌────────────┐  │    │          │  │  timeline[]      │    │
│  │  │ Payment    │  │    │          │  │  resolution?     │    │
│  │  │Transaction │  │    │          │  └──────────────────┘    │
│  │  │  (1:N)     │  │    │          └──────────────────────────┘
│  │  └────────────┘  │    │
│  └──────────────────┘    │
└───────────┬──────────────┘
            │ (application layer, via IWalletPort)
            ↓
┌─────────────────────────────────────────────────────────────────────────────────┐
│                              WALLET DOMAIN                                      │
│                                                                                 │
│  ┌──────────────────┐                                                           │
│  │  WalletAccount   │                                                           │
│  │   (Aggregate)    │                                                           │
│  │                  │     1:N (owned)         ┌────────────────────┐             │
│  │  balance:        │────────────────────────→│ WalletReservation  │             │
│  │   WalletBalance  │                         │   (Entity)         │             │
│  │                  │     1:N (append-only)    └────────────────────┘             │
│  │                  │────────────────────────→┌────────────────────┐             │
│  │                  │                         │ WalletLedgerEntry  │             │
│  └──────────────────┘                         │   (Entity, audit)  │             │
│                                               └────────────────────┘             │
└─────────────────────────────────────────────────────────────────────────────────┘
```

---

### Trade Domain

#### Trade (Aggregate Root)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `TradeId` (UUID v4) | Primary identifier |
| `buyerId` | string | Buyer's user ID |
| `sellerId` | string | Seller's user ID |
| `type` | `TradeType` | Type of trade |
| `state` | `TradeState` | Current lifecycle state |
| `suspendedFromState` | `TradeState?` | State before suspension (null if not suspended) |
| `expiresAt` | `Date?` | Expiry timestamp (optional) |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

**Domain Events Raised:** `TradeCreated`, `TradePaymentInitiated`, `TradePaymentFailed`, `TradeEnteredEscrow`, `TradeCompleted`, `TradeCancelled`, `TradeDisputed`, `TradeSuspended`, `TradeResumed`, `TradeSellerConfirmationRequested`, `TradeExpired`

#### TradeMessage (Entity)

| Field | Type | Description |
|-------|------|-------------|
| `id` | string (UUID) | Primary identifier |
| `tradeId` | `TradeId` | FK → Trade |
| `authorId` | string | Author's user ID |
| `authorType` | `MessageAuthorType` | `BUYER`, `SELLER`, `ADMIN`, `SYSTEM` |
| `content` | string | Message content (max 5000 chars) |
| `isDisputeEvidence` | boolean | Flagged as evidence |
| `metadata` | `Record?` | Optional metadata |
| `createdAt` | `Date` | Immutable; append-only |

---

### Wallet Domain

#### WalletAccount (Aggregate Root)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `WalletId` (UUID v4) | Primary identifier |
| `userId` | string | Owner's user ID |
| `currency` | string (ISO 4217) | Wallet currency (single-currency per wallet) |
| `status` | `WalletStatus` | `ACTIVE`, `FROZEN`, `CLOSED` |
| `balance` | `WalletBalance` | Composite: available + reserved |
| `reservations` | `Map<id, WalletReservation>` | Owned active reservations |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

**Operations:** `credit()`, `debit()`, `reserve()`, `settleReservation()`, `releaseReservation()`, `freeze()`, `unfreeze()`, `close()`

#### WalletReservation (Entity, owned by WalletAccount)

| Field | Type | Description |
|-------|------|-------------|
| `id` | string (UUID) | Primary identifier |
| `walletId` | `WalletId` | FK → WalletAccount |
| `amount` | `Money` | Reserved amount |
| `currency` | string | ISO 4217 code |
| `status` | `ReservationStatus` | `ACTIVE` → `SETTLED`/`RELEASED`/`EXPIRED` |
| `referenceId` | string | External reference (e.g., tradeId or paymentId) |
| `referenceType` | string | Reference category (e.g., `"payment"`, `"trade"`) |
| `expiresAt` | `Date?` | Auto-expiry timestamp |
| `reservedAt` | `Date` | When reserved |
| `settledAt` | `Date?` | When settled |
| `releasedAt` | `Date?` | When released |
| `expiredAt` | `Date?` | When expired |

#### WalletLedgerEntry (Entity, immutable audit trail)

| Field | Type | Description |
|-------|------|-------------|
| `id` | string (UUID) | Primary identifier |
| `walletId` | `WalletId` | FK → WalletAccount |
| `type` | `LedgerEntryType` | Entry type |
| `amount` | number | Amount in smallest currency unit |
| `currency` | string | ISO 4217 code |
| `availableBalanceAfter` | number | Snapshot after operation |
| `reservedBalanceAfter` | number | Snapshot after operation |
| `referenceId` | string | External reference |
| `referenceType` | string | Reference category |
| `correlationId` | string | Request correlation ID |
| `recordedAt` | `Date` | Immutable; append-only; never modified or deleted |

#### Value Objects

**Money** — Integer-only, currency-safe:
| Field | Type | Constraints |
|-------|------|-------------|
| `amount` | integer | ≥ 0, smallest currency unit (cents / won) |
| `currency` | string | 3-letter ISO 4217 |

Operations: `add()`, `subtract()` — throw on currency mismatch. All arithmetic returns new instances (immutable).

**WalletBalance** — Composite:
| Field | Type | Invariant |
|-------|------|-----------|
| `available` | `Money` | ≥ 0 |
| `reserved` | `Money` | ≥ 0 |
| `total` | `Money` (computed) | = available + reserved |

---

### Payment Domain

#### PaymentRequest (Aggregate Root)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `PaymentId` (UUID v4) | Primary identifier |
| `tradeId` | `TradeId` | FK → Trade (1:1 enforced) |
| `payerId` | string | Buyer's user ID |
| `amount` | integer | Payment amount (smallest currency unit) |
| `currency` | string | ISO 4217 code |
| `paymentMethod` | `PaymentMethod` | `MILEAGE`, `EXTERNAL_PG` |
| `status` | `PaymentStatus` | Current lifecycle state |
| `currentTransactionId` | string? | Active transaction reference |
| `failureReason` | string? | Last failure reason |
| `transactions` | `Map<id, PaymentTransaction>` | Owned transaction history |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

#### PaymentTransaction (Entity, owned by PaymentRequest)

| Field | Type | Description |
|-------|------|-------------|
| `id` | string (UUID) | Primary identifier |
| `paymentRequestId` | `PaymentId` | FK → PaymentRequest |
| `channel` | `PaymentMethod` | `MILEAGE` or `EXTERNAL_PG` |
| `amount` | integer | Transaction amount |
| `currency` | string | ISO 4217 code |
| `status` | `PaymentTransactionStatus` | Transaction lifecycle state |
| `pgReference` | string? | Payment gateway reference (external PG only) |
| `failureReason` | string? | Failure reason if failed |
| `createdAt` | `Date` | Creation timestamp |
| `submittedAt` | `Date?` | When submitted to gateway |
| `succeededAt` | `Date?` | When charge succeeded |
| `failedAt` | `Date?` | When charge failed |
| `cancelledAt` | `Date?` | When voided |

#### IdempotencyKey (Value Object)

| Field | Type | Constraints |
|-------|------|-------------|
| `value` | string | 1–255 chars, no leading/trailing whitespace |

Maps to `paymentId` for deduplication. Stored in separate repository index.

---

### Dispute Domain

#### Dispute (Aggregate Root)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `DisputeId` (UUID v4) | Primary identifier |
| `tradeId` | `TradeId` | FK → Trade |
| `raisedByUserId` | string | User who raised the dispute |
| `againstUserId` | string | User the dispute is against |
| `reason` | `DisputeReason` | Reason category |
| `description` | string | Free-text description (max 2000 chars) |
| `state` | `DisputeState` | Current lifecycle state |
| `assignedTo` | string? | Reviewer ID |
| `timeline` | `DisputeTimelineEntry[]` | Append-only audit log |
| `resolution` | `DisputeResolution?` | Final resolution (if resolved) |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

**DisputeResolution** (Value Object): `outcome`, `resolvedBy`, `reason`, `resolvedAt`
**DisputeTimelineEntry** (Value Object): `id`, `action`, `actorId`, `note`, `createdAt` — immutable audit record

---

### Listing Domain

#### Listing (Aggregate Root)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `ListingId` (UUID v4) | Primary identifier |
| `sellerId` | string | Seller's user ID |
| `gameCode` | string | Game identifier (max 50 chars) |
| `productType` | `ProductType` | Item category |
| `title` | string | Listing title (max 200 chars) |
| `price` | integer | Price in smallest currency unit |
| `currency` | string | ISO 4217 code |
| `quantity` | integer | Available quantity (≥ 0) |
| `status` | `ListingStatus` | Current lifecycle state |
| `attributes` | `ProductAttributeCollection` | Typed key-value attributes |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

**Operations:** `publish()`, `decreaseQuantity()` (auto `SOLD_OUT` at 0), `restock()` (auto `ACTIVE` from `SOLD_OUT`), `suspend()`, `restore()`, `close()`, `updatePrice()`, `updateTitle()`, `updateQuantity()`, `setAttribute()`, `removeAttribute()`

#### AccountListing (Aggregate Root, separate from Listing)

| Field | Type | Description |
|-------|------|-------------|
| `id` | `AccountListingId` (UUID v4) | Primary identifier |
| `listingId` | `ListingId` | FK → Listing (composition, 1:1) |
| `sellerId` | string | Seller's user ID |
| `gameCode` | string | Game identifier |
| `accountStatus` | `AccountStatus` | `PENDING_VERIFICATION` → `VERIFIED` → `FLAGGED`/`REVOKED` |
| `attributes` | `ProductAttributeCollection` | Account-specific attributes |
| `flagReason` | string? | Reason for flagging |
| `revokeReason` | string? | Reason for revocation |
| `version` | number | Optimistic concurrency version |
| `createdAt` | `Date` | Creation timestamp |
| `updatedAt` | `Date` | Last modification timestamp |

> A listing is **tradeable** when BOTH `Listing.status == ACTIVE` with `quantity > 0` AND `AccountListing.accountStatus == VERIFIED`.

---

### Cross-Domain Relationship Summary

| From | To | Relationship | Linked By |
|------|----|-------------|-----------|
| **PaymentRequest** | **Trade** | 1:1 | `PaymentRequest.tradeId` → `Trade.id` |
| **Dispute** | **Trade** | N:1 | `Dispute.tradeId` → `Trade.id` |
| **TradeMessage** | **Trade** | N:1 | `TradeMessage.tradeId` → `Trade.id` |
| **WalletReservation** | **Trade/Payment** | N:1 (indirect) | `WalletReservation.referenceId` + `referenceType` |
| **WalletLedgerEntry** | **Trade/Payment** | N:1 (indirect) | `WalletLedgerEntry.referenceId` + `referenceType` |
| **AccountListing** | **Listing** | 1:1 | `AccountListing.listingId` → `Listing.id` |
| **Listing** | **Trade** | N:1 (application layer) | Listing.decreaseQuantity() called when trade created |
| **Trade** | **Wallet** | Indirect (via port) | Buyer/seller wallet operations via `IWalletPort` |

### Cross-Domain Communication Rules

1. **No direct imports** between domains — all communication via port interfaces (`IWalletPort`, `IPaymentPort`, etc.)
2. **Domain events** drive asynchronous cross-domain flows (e.g., `TradeCompleted` → wallet settlement)
3. **Application layer orchestrators** coordinate multi-domain operations (e.g., `ProcessPaymentUseCase`)
4. **Referential integrity** maintained by application layer, not foreign keys — domains are independently deployable

### Persistence Strategy

| Pattern | Description |
|---------|-------------|
| **Aggregates** | Stored as single rows with owned entities serialized as snapshots |
| **Ledger entries** | Separate append-only table; never modified post-creation |
| **Timeline entries** | Embedded in dispute aggregate; append-only |
| **Transactions** | Embedded in payment aggregate; immutable after terminal state |
| **Reservations** | Embedded in wallet snapshot; also queryable separately |
| **Concurrency** | Optimistic locking via `version` field on all aggregates |
| **Idempotency** | Payment domain maintains idempotency key → paymentId index |
| **Schema isolation** | Each domain has dedicated PostgreSQL schema (`trade.*`, `wallet.*`, `payment.*`) |

### Feature Flags

| Flag | Controls |
|------|----------|
| `TRADE_ESCROW_ENABLED` | Whether trades can enter escrow |
| `WALLET_HOLD_ENABLED` | Whether wallet reservations are permitted |
| `PAYMENT_STRIPE_ENABLED` | Whether Stripe gateway is active |
| `RISK_AUTO_SUSPEND_ENABLED` | Whether risk engine can auto-suspend trades |
| `NOTIFICATION_EMAIL_ENABLED` | Whether email notifications fire |
| `NOTIFICATION_PUSH_ENABLED` | Whether push notifications fire |

---

*Generated from codebase analysis — Phase 1+2, 539 TypeScript source files across 7 bounded contexts.*
