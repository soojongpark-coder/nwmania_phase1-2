# Itemmania Backend — State Management Guidelines

## 1. Philosophy

State lives in the domain. The application layer orchestrates transitions.
The infrastructure layer persists them. These three responsibilities must never blur.

Core rules:
- Aggregates are the **single source of truth** for their own state.
- State transitions are **explicit methods** with guard conditions.
- Invalid state transitions **always** raise a `DomainException` — they never silently fail.
- The persisted state must always be **consistent with the last successfully committed
  aggregate mutation**.

---

## 2. Trade State Machine

```
                ┌────────────┐
                │  PENDING   │ ← initial state on offer match
                └─────┬──────┘
                      │ payment initiated
                      ▼
               ┌─────────────┐
               │ IN_PAYMENT  │
               └──────┬──────┘
          ┌───────────┴──────────┐
          │ succeeded            │ failed
          ▼                      ▼
   ┌────────────┐         ┌────────────┐
   │ IN_ESCROW  │         │  PAYMENT_  │
   │            │         │  FAILED    │ → can retry (back to PENDING)
   └─────┬──────┘         └────────────┘
         │ items confirmed
         ▼
   ┌─────────────┐
   │  COMPLETED  │ ← terminal
   └─────────────┘

   From any non-terminal state:
   → CANCELLED  (user or system)
   → DISPUTED   (user raises dispute)
   → SUSPENDED  (risk flag raised)
```

### Trade State Definitions

| State | Meaning |
|---|---|
| `PENDING` | Offer matched; awaiting payment initiation |
| `IN_PAYMENT` | Payment initiated with PSP; awaiting confirmation |
| `PAYMENT_FAILED` | PSP returned failure; trade may be retried |
| `IN_ESCROW` | Payment succeeded; items held pending delivery confirmation |
| `COMPLETED` | Both sides confirmed; funds released |
| `CANCELLED` | Cancelled by user or system before completion |
| `DISPUTED` | User raised a dispute; manual review required |
| `SUSPENDED` | Risk domain flagged the trade; blocked from progression |

### Valid Transitions

| From | To | Trigger |
|---|---|---|
| `PENDING` | `IN_PAYMENT` | Payment initiated |
| `PENDING` | `CANCELLED` | User cancels or offer expires |
| `PENDING` | `SUSPENDED` | Risk flag raised |
| `IN_PAYMENT` | `IN_ESCROW` | `payment.payment.succeeded` received |
| `IN_PAYMENT` | `PAYMENT_FAILED` | `payment.payment.failed` received |
| `PAYMENT_FAILED` | `IN_PAYMENT` | User retries payment |
| `PAYMENT_FAILED` | `CANCELLED` | Retry limit exceeded or user cancels |
| `IN_ESCROW` | `COMPLETED` | Both parties confirm item exchange |
| `IN_ESCROW` | `DISPUTED` | Either party raises a dispute |
| `IN_ESCROW` | `SUSPENDED` | Risk flag raised |
| `DISPUTED` | `COMPLETED` | Admin resolves in favour of completion |
| `DISPUTED` | `CANCELLED` | Admin resolves in favour of cancellation |
| `SUSPENDED` | `PENDING` | Risk flag resolved (pre-payment) |
| `SUSPENDED` | `IN_ESCROW` | Risk flag resolved (post-payment) |

Any unlisted transition must throw `InvalidTradeTransitionException`.

---

## 3. Wallet State Machine

```
       ┌────────┐
       │ ACTIVE │ ← created state
       └────┬───┘
            │ risk flag / admin action
            ▼
       ┌────────┐
       │ FROZEN │ ← read-only; no debits or holds allowed
       └────┬───┘
            │ risk resolved / admin action
            ▼
       ┌────────┐    ┌─────────┐
       │ ACTIVE │    │ CLOSED  │ ← terminal; admin only
       └────────┘    └─────────┘
```

### Wallet State Rules
- A `FROZEN` wallet rejects `debit` and `placeHold` operations with
  `WalletFrozenException`.
- A `CLOSED` wallet rejects all mutation operations.
- `ACTIVE` → `CLOSED` requires a zero balance check. If balance > 0, throw
  `WalletCloseWithBalanceException`.
- Balance is a value object (`Money`) — it must never go below zero. Enforce this in
  `Wallet.debit()`.

---

## 4. Payment State Machine

```
       ┌───────────┐
       │ INITIATED │ ← created when trade triggers payment
       └─────┬─────┘
             │ sent to PSP
             ▼
       ┌────────────┐
       │ PROCESSING │
       └──────┬─────┘
       ┌──────┴──────┐
       │             │
       ▼             ▼
  ┌──────────┐  ┌────────┐
  │SUCCEEDED │  │ FAILED │
  └──────────┘  └────┬───┘
                     │ refund issued
                     ▼
               ┌──────────┐
               │ REFUNDED │ ← terminal
               └──────────┘

  SUCCEEDED → REFUNDED  (full or partial refund)
```

### Payment State Rules
- A `SUCCEEDED` payment may transition to `REFUNDED` but not back to any earlier state.
- A `FAILED` payment is terminal unless a retry creates a **new** Payment aggregate.
  (Retries are new payments, not mutations of a failed one.)
- The `Refund` entity is a child of `Payment`. One payment may have multiple partial
  refunds. The sum of refunds must not exceed the original payment amount.

---

## 5. Risk Flag State Machine

```
       ┌──────┐
       │ OPEN │ ← raised automatically or by admin
       └──┬───┘
          │ reviewed
          ▼
   ┌─────────────┐
   │ UNDER_REVIEW│
   └──────┬──────┘
     ┌────┴─────┐
     │          │
     ▼          ▼
┌──────────┐ ┌───────────┐
│ RESOLVED │ │ DISMISSED │  ← both terminal
└──────────┘ └───────────┘
```

### Risk Flag Rules
- Only `OPEN` flags block trade progression. `UNDER_REVIEW` does not add a new block
  but does not release the existing block.
- `RESOLVED` publishes `risk.flag.resolved`, allowing suspended entities to continue.
- `DISMISSED` means the flag was a false positive — no state change to the flagged entity.
- Multiple flags can exist for the same entity. All must be `RESOLVED` or `DISMISSED`
  before suspension is lifted.

---

## 6. Notification State Machine

```
       ┌─────────┐
       │ PENDING │
       └────┬────┘
            │
       ┌────┴─────┐
       │          │
       ▼          ▼
  ┌────────┐ ┌──────────┐
  │  SENT  │ │  FAILED  │ → retry queue
  └────────┘ └────┬─────┘
                  │ max retries exceeded
                  ▼
            ┌────────────┐
            │ SUPPRESSED │ ← no more delivery attempts
            └────────────┘
```

---

## 7. State Transition Implementation Pattern

All transitions follow this pattern in the aggregate:

```typescript
// In Trade aggregate (domain/entities/Trade.entity.ts)

markInEscrow(): void {
  // 1. Guard: validate current state
  if (this._status !== TradeStatus.IN_PAYMENT) {
    throw new InvalidTradeTransitionException(
      this._status,
      TradeStatus.IN_ESCROW,
    );
  }

  // 2. Mutate state
  this._status = TradeStatus.IN_ESCROW;
  this._escrowAt = new Date();

  // 3. Record domain event
  this.addDomainEvent(
    new TradeInEscrow({
      tradeId: this.id,
      occurredAt: this._escrowAt,
      correlationId: this._correlationId,
    }),
  );
}
```

The **application service** is responsible for:
1. Loading the aggregate from the repository
2. Calling the transition method (e.g. `trade.markInEscrow()`)
3. Persisting the aggregate (commits the new state)
4. Dispatching collected domain events (after commit, not inside the transaction)

```typescript
// In TradeApplicationService (application/services/TradeApplicationService.ts)

async handlePaymentSucceeded(event: PaymentSucceeded): Promise<void> {
  const trade = await this._tradeRepo.findByPaymentId(event.paymentId);
  if (!trade) return; // idempotency: already processed or unrelated

  trade.markInEscrow(); // domain enforces the guard

  await this._tradeRepo.save(trade); // persist new state

  await this._eventBus.publishAll(trade.pullDomainEvents()); // dispatch events
}
```

---

## 8. Idempotency

All event handlers and payment endpoints must be idempotent.

### Pattern
1. Before processing, check if the event `eventId` has already been handled
   (use an `OutboxEntry` or `ProcessedEvent` table keyed by `eventId`).
2. If already processed, return early — do not re-apply the state transition.
3. Mark as processed atomically within the same database transaction as the state
   mutation (outbox pattern).

```typescript
async handlePaymentSucceeded(event: PaymentSucceeded): Promise<void> {
  const alreadyHandled = await this._outbox.exists(event.eventId);
  if (alreadyHandled) return;

  // ... apply transition, save aggregate ...

  await this._outbox.markHandled(event.eventId); // same transaction
}
```

---

## 9. Optimistic Concurrency

Aggregates carry a `version` field (integer, starts at 0, incremented on each save).
The repository implementation uses an optimistic lock check:

```sql
UPDATE trades SET status = ?, version = version + 1
WHERE id = ? AND version = ?
```

If the update affects 0 rows, throw `ConcurrencyConflictException`. The application layer
may retry the operation a configurable number of times before surfacing an error.

---

## 10. Prohibited State Management Patterns

| Pattern | Why it's prohibited |
|---|---|
| Setting `entity.status = ...` directly from outside the entity | Bypasses invariant guards and event emission |
| Reading entity state and branching in a service to decide persistence | Logic belongs in the aggregate method |
| Mutating state inside an event handler before checking idempotency | Can cause duplicate state transitions |
| Dispatching domain events inside a DB transaction | Events published to an external bus mid-transaction can create partial-success scenarios |
| Storing state as raw strings instead of typed enums | Loses compiler and runtime validation |
| Aggregates with no version field | Cannot detect concurrent writes |
