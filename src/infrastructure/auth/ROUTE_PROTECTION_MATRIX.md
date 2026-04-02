# Route Protection Matrix

## Legend

| Symbol | Meaning |
|--------|---------|
| 🔓 | Public — no authentication required |
| 🔑 | `authGuard` — authenticated user required (401 if not) |
| 🛡️ | `roleGuard(roles)` — specific role required (403 if wrong role) |
| 👤 | Ownership check — application layer verifies user owns the resource |

## Health (public)

| Method | Path | Guard | Roles | Ownership |
|--------|------|-------|-------|-----------|
| GET | `/health` | 🔓 | — | — |
| GET | `/health/ready` | 🔓 | — | — |

## Better Auth (handled by Better Auth)

| Method | Path | Guard | Notes |
|--------|------|-------|-------|
| ALL | `/api/auth/*` | Better Auth | signup, login, logout, session, verify |

## Trade

| Method | Path | Guard | Roles | Ownership |
|--------|------|-------|-------|-----------|
| POST | `/api/v1/trades` | 🔑 | any authenticated | 👤 buyerId = caller |
| GET | `/api/v1/trades/:id` | 🔑 | any authenticated | 👤 buyer or seller |
| POST | `/api/v1/trades/:tradeId/complete` | 🔑 | any authenticated | 👤 buyer or seller |
| POST | `/api/v1/trades/:tradeId/cancel` | 🔑 | any authenticated | 👤 buyer or seller |

## Buy Request (cross-domain)

| Method | Path | Guard | Roles | Ownership |
|--------|------|-------|-------|-----------|
| POST | `/api/v1/buy-requests` | 🔑 | any authenticated | 👤 buyerId = caller |

## Payment (cross-domain)

| Method | Path | Guard | Roles | Ownership |
|--------|------|-------|-------|-----------|
| POST | `/api/v1/payments/:id/process` | 🔑 | any authenticated | 👤 buyer of linked trade |

## Wallet

| Method | Path | Guard | Roles | Ownership |
|--------|------|-------|-------|-----------|
| GET | `/api/v1/wallets/:walletId/balance` | 🔑 | any authenticated | 👤 wallet owner |

## Admin — Trade & Payment

| Method | Path | Guard | Roles |
|--------|------|-------|-------|
| GET | `/api/v1/admin/trades/:tradeId` | 🔑 + 🛡️ | admin, cs_operator, fraud_reviewer, finance_operator |
| GET | `/api/v1/admin/payments/:id` | 🔑 + 🛡️ | admin, cs_operator, fraud_reviewer, finance_operator |

## Admin — Wallet & Reservations

| Method | Path | Guard | Roles |
|--------|------|-------|-------|
| GET | `/api/v1/admin/wallets/users/:userId` | 🔑 + 🛡️ | admin, finance_operator |
| GET | `/api/v1/admin/reservations/:referenceId` | 🔑 + 🛡️ | admin, finance_operator |

## Ownership Policy (application layer)

Ownership checks happen INSIDE use cases via `RequestContext.getUserId()`:

```typescript
// Example in a use case:
const userId = RequestContext.getUserId();
if (trade.buyerId !== userId && trade.sellerId !== userId) {
  return Result.fail(new ForbiddenException('Not a participant'));
}
```

These checks are NOT in the guard middleware — they're business rules that depend on the specific entity being accessed.

## Future Routes (not yet implemented)

| Method | Path | Guard | Roles |
|--------|------|-------|-------|
| POST | `/api/v1/disputes` | 🔑 | buyer or seller |
| POST | `/api/v1/admin/disputes/:id/resolve` | 🔑 + 🛡️ | admin, fraud_reviewer |
| POST | `/api/v1/admin/disputes/:id/assign` | 🔑 + 🛡️ | admin, cs_operator |
| POST | `/api/v1/admin/corrections` | 🔑 + 🛡️ | admin |
| GET | `/api/v1/admin/diagnostics` | 🔑 + 🛡️ | admin |
| GET | `/api/v1/admin/users/:userId/history` | 🔑 + 🛡️ | admin, cs_operator, fraud_reviewer |
