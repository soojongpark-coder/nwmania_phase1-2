# Itemmania Backend — Domain Boundaries

## 1. Bounded Contexts

Five bounded contexts exist in Phase 1. Each is an autonomous unit with its own:
- Language (ubiquitous language)
- Data model (no shared DB tables)
- Aggregate roots
- Published events and subscribed events

```
┌──────────┐     ┌──────────┐     ┌───────────┐
│  Trade   │────▶│  Wallet  │     │  Payment  │
└──────────┘     └──────────┘     └───────────┘
     │                                   │
     │                                   │
     ▼                                   ▼
┌──────────┐                      ┌──────────────┐
│   Risk   │                      │ Notification │
└──────────┘                      └──────────────┘
```

Arrows indicate **event flow direction**, not ownership.

---

## 2. Domain Definitions

### 2.1 Trade Domain
**Responsibility:** Managing the lifecycle of item trades between users.
Includes offer creation, matching, negotiation, and completion.

**Owns:**
- `Trade` aggregate root
- `Offer` aggregate root
- `TradeItem` value object
- `TradeStatus` enum (`PENDING`, `ACCEPTED`, `IN_ESCROW`, `COMPLETED`, `CANCELLED`, `DISPUTED`)

**Does NOT own:**
- Wallet balances or transactions
- Payment processor interactions
- Notification delivery

**Publishes:**
- `trade.trade.completed`
- `trade.trade.cancelled`
- `trade.offer.created`
- `trade.offer.expired`
- `trade.trade.disputed`

**Subscribes to:**
- `payment.payment.succeeded` → to mark trade as `IN_ESCROW`
- `payment.payment.failed` → to revert trade to `PENDING` or `CANCELLED`
- `risk.flag.raised` → to suspend a trade pending review

**Integration Rules:**
- Trade may call the `IWalletPort` (outbound port) to **query** a user's available
  balance before allowing offer creation. It must NOT import `WalletRepository` or
  any Wallet aggregate.
- Trade must NOT initiate payments. It publishes `trade.trade.completed` and Payment
  domain reacts.

---

### 2.2 Wallet Domain
**Responsibility:** Managing user balances, credits, debits, holds, and transaction history.

**Owns:**
- `Wallet` aggregate root
- `WalletTransaction` entity
- `Money` value object
- `WalletStatus` enum (`ACTIVE`, `FROZEN`, `CLOSED`)
- `TransactionType` enum (`CREDIT`, `DEBIT`, `HOLD`, `RELEASE`)

**Does NOT own:**
- Trade logic or state
- Payment provider credentials
- Notification preferences

**Publishes:**
- `wallet.balance.debited`
- `wallet.balance.credited`
- `wallet.wallet.frozen`
- `wallet.hold.placed`
- `wallet.hold.released`

**Subscribes to:**
- `trade.trade.completed` → to release held funds and credit the seller
- `payment.payment.succeeded` → to credit the wallet after deposit
- `payment.refund.issued` → to credit wallet for refund

**Integration Rules:**
- Wallet exposes an `IWalletPort` interface so other domains (Trade, Payment) can
  query balance or request holds **without** importing Wallet internals.
- Wallet NEVER imports from Trade or Payment. All coupling is inbound via events.

---

### 2.3 Payment Domain
**Responsibility:** Interfacing with external payment providers (PSP). Initiating charges,
refunds, and tracking payment status.

**Owns:**
- `Payment` aggregate root
- `Refund` entity
- `PaymentMethod` value object
- `PaymentStatus` enum (`INITIATED`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `REFUNDED`)
- `PaymentProvider` enum (`STRIPE`, `PAYPAL`, `INTERNAL`)

**Does NOT own:**
- Wallet balances
- Notification delivery mechanisms
- Trade business rules

**Publishes:**
- `payment.payment.initiated`
- `payment.payment.succeeded`
- `payment.payment.failed`
- `payment.refund.issued`

**Subscribes to:**
- `trade.trade.completed` → to initiate the payment charge
- `wallet.hold.placed` → to confirm funds are reserved before charging

**Integration Rules:**
- Payment sends notifications via the `INotificationPort` (outbound port). It calls
  the port with a `NotificationRequest` DTO. It must NOT import `NotificationService`
  or any Notification aggregate.
- Payment must NOT access WalletRepository. It calls `IWalletPort` for read-only
  balance checks if needed.
- PSP webhook ingestion lives in Payment infrastructure. Domain layer remains pure.

---

### 2.4 Risk Domain
**Responsibility:** Evaluating entities (users, trades, wallets) for fraud, abuse, and
policy violations. Raising and resolving risk flags.

**Owns:**
- `RiskFlag` aggregate root
- `RiskScore` value object
- `RiskSeverity` enum (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`)
- `RiskFlagStatus` enum (`OPEN`, `UNDER_REVIEW`, `RESOLVED`, `DISMISSED`)
- `RiskRuleResult` value object

**Does NOT own:**
- Trade state — it only reads trade event data
- Wallet balances — it reads signals, never mutates
- User accounts (belongs to a future Identity domain)

**Publishes:**
- `risk.flag.raised`
- `risk.flag.resolved`
- `risk.score.updated`

**Subscribes to:**
- `trade.trade.completed` → to run post-trade risk evaluation
- `trade.offer.created` → to evaluate offer before acceptance
- `payment.payment.failed` → repeated failures increase user risk score
- `wallet.wallet.frozen` → signals to correlated risk flags

**Integration Rules:**
- Risk is a **passive observer** by default. It reacts to events; it does not block
  domain flows synchronously unless a synchronous RPC port is explicitly defined.
- Risk exposes an `IRiskPort` so the Application layer of Trade or Payment can
  perform a **synchronous pre-check** (e.g. before creating an offer) if required.
  This port returns a `RiskCheckResult` DTO — it never leaks Risk internals.
- The Risk domain must be **deployable independently** — all its logic depends only
  on event data and its own persisted state.

---

### 2.5 Notification Domain
**Responsibility:** Delivering messages to users via email, push, in-app, and SMS channels.
Tracking delivery status and user preferences.

**Owns:**
- `Notification` aggregate root
- `NotificationChannel` enum (`EMAIL`, `PUSH`, `IN_APP`, `SMS`)
- `NotificationStatus` enum (`PENDING`, `SENT`, `FAILED`, `SUPPRESSED`)
- `NotificationTemplate` entity
- `DeliveryAttempt` entity

**Does NOT own:**
- Payment status or business rules
- Trade state
- User identity (reads user contact info via `IUserReadPort`)

**Publishes:**
- `notification.notification.sent`
- `notification.notification.failed`

**Subscribes to:**
- `trade.trade.completed` → send completion summary to both parties
- `trade.trade.cancelled` → send cancellation notice
- `payment.payment.succeeded` → send payment receipt
- `payment.payment.failed` → send failure alert
- `risk.flag.raised` → send account alert (if severity >= HIGH)
- `wallet.wallet.frozen` → send account suspension notice

**Integration Rules:**
- Notification is always a **terminal consumer** — it never publishes events that
  other business domains subscribe to (except its own delivery-status events for
  auditing).
- Other domains call `INotificationPort` to dispatch notifications. They MUST NOT
  import `NotificationService` or any Notification aggregate.
- Template resolution, channel routing, and preference checks live entirely within
  Notification's own Application layer.

---

## 3. Cross-Domain Communication Rules

### Rule 1 — No Direct Aggregate Imports
A domain MUST NOT import another domain's aggregate root, entity, or repository.
All cross-domain data access goes through:
- An **outbound port interface** (synchronous, for query/command)
- Or a **domain event** (asynchronous, for reaction)

### Rule 2 — Port Interfaces Live in the Caller's Application Layer
```
src/domains/trade/application/ports/driven/IWalletPort.ts   ← owned by Trade
```
The implementation of `IWalletPort` lives in Wallet's infrastructure and is injected
at startup. Trade defines what it needs; Wallet fulfills the contract.

### Rule 3 — Shared DTOs Are Explicit
If domain A sends data to domain B via a port, the DTO for that data lives in the
**shared kernel** (`src/shared/`) only if it is genuinely cross-cutting. Otherwise,
the caller defines the request shape and the adapter maps it.

### Rule 4 — Events Are the Primary Integration Mechanism
Prefer event-driven integration over synchronous ports. Synchronous ports are reserved
for cases where a result is needed before the calling operation can proceed
(e.g., balance check before offer creation).

### Rule 5 — No Shared Database Tables
Each domain owns its own set of tables. In Phase 1 this is enforced by convention
(prefixed table names: `trade_*`, `wallet_*`, `payment_*`, `risk_*`, `notification_*`).
In Phase 2+ this becomes a hard boundary at the service level.

### Rule 6 — Risk and Notification Are Always Replaceable
Both Risk and Notification must be implementable as stubs without breaking any other
domain. Their port interfaces must remain stable and their internal logic must not
leak into any caller.

---

## 4. Prohibited Couplings

| Caller | Target | Prohibited Action |
|---|---|---|
| Trade | Wallet | Importing `WalletRepository`, `WalletAggregate`, or mutating balance |
| Trade | Payment | Initiating payment directly; must publish event instead |
| Payment | Notification | Importing `NotificationService` or `NotificationRepository` |
| Risk | Any domain | Mutating state in another domain's aggregate |
| Notification | Any domain | Publishing events that drive business flows |
| Any domain | Any domain | Sharing a database table |

---

## 5. Anti-Corruption Layers

When integrating with external systems (PSP webhooks, email providers), each domain's
infrastructure layer is responsible for translating external payloads into internal
domain events or commands. This translation layer is the **Anti-Corruption Layer (ACL)**
and must:
- Live in `<domain>/infrastructure/messaging/` or `<domain>/infrastructure/http/`
- Translate, validate, and sanitise all external data before it enters the domain
- Never allow raw third-party types to leak past the infrastructure boundary
