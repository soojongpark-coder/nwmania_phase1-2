# Itemmania Backend — Architecture Reference

## 1. Overview

The Itemmania backend is structured as a **modular monolith** in Phase 1, designed for
incremental extraction into microservices in later phases. Each domain is a self-contained
vertical slice with strict internal layering and explicitly defined integration boundaries.

Architecture style: **Clean Architecture + Domain-Driven Design (DDD)**

---

## 2. Top-Level Folder Structure

```
src/
├── shared/                         # Shared kernel — primitives used across ALL domains
│   ├── domain/
│   │   ├── base/                   # Entity, AggregateRoot, ValueObject, DomainEvent
│   │   ├── exceptions/             # DomainException, ApplicationException base classes
│   │   └── result/                 # Result<T, E> — replaces raw throws in app layer
│   ├── application/
│   │   └── interfaces/             # IUseCase<TIn,TOut>, IQuery, ICommand contracts
│   └── infrastructure/
│       ├── events/                 # IEventBus, IEventHandler interfaces
│       └── persistence/            # IRepository<T>, IUnitOfWork base interfaces
│
├── domains/                        # One sub-folder per bounded context
│   ├── trade/
│   ├── wallet/
│   ├── payment/
│   ├── risk/
│   └── notification/
│
├── infrastructure/                 # Concrete cross-cutting implementations
│   ├── database/                   # ORM setup, migrations, connection pool
│   ├── messaging/                  # Event bus implementation (e.g. in-process, Kafka)
│   ├── http/                       # Global middleware, exception filter, request logger
│   └── config/                     # Env loading, config schema validation
│
└── main.ts                         # Bootstrap: DI container wiring, server start
```

---

## 3. Per-Domain Folder Structure

Every domain under `src/domains/<domain>/` follows this exact layout:

```
<domain>/
├── domain/                         # Pure business rules — NO framework dependencies
│   ├── entities/                   # Aggregate roots and child entities
│   ├── value-objects/              # Immutable typed values (Money, TradeId, etc.)
│   ├── enums/                      # Domain enumerations (TradeStatus, WalletType, etc.)
│   ├── events/                     # Domain events raised by aggregates
│   ├── exceptions/                 # Domain-specific exceptions (extend DomainException)
│   ├── repository/                 # Repository INTERFACES only (no implementation)
│   └── services/                   # Domain services (stateless logic spanning entities)
│
├── application/                    # Orchestration — depends on domain layer only
│   ├── commands/                   # Command DTOs (write operations)
│   ├── queries/                    # Query DTOs (read operations)
│   ├── dtos/                       # Response/transfer shapes (never expose entities)
│   ├── services/                   # Application services / use-case handlers
│   └── ports/                      # Outbound ports — what this domain needs externally
│       ├── driven/                 # e.g. IWalletPort used by Trade (not WalletRepo!)
│       └── driving/                # Entry points — usually implemented by HTTP layer
│
└── infrastructure/                 # Adapters — implements domain & application interfaces
    ├── persistence/
    │   ├── repositories/           # Concrete repository implementations (ORM-backed)
    │   └── mappers/                # DB row ↔ Domain entity mapping
    ├── http/
    │   ├── controllers/            # Route handlers — thin, delegate to app services
    │   └── validators/             # Request schema validation (e.g. Zod/class-validator)
    └── messaging/
        ├── publishers/             # Publishes domain events to the event bus
        └── subscribers/            # Handles events from other domains
```

---

## 4. Layer Rules (Dependency Direction)

```
  [ Infrastructure ]
        ↓  depends on
  [ Application ]
        ↓  depends on
  [ Domain ]
        ↓  depends on
  [ Shared Kernel ]
```

- **Domain** layer has zero external dependencies (no ORM, no HTTP, no framework).
- **Application** layer may import from Domain and Shared. Never from Infrastructure.
- **Infrastructure** layer implements interfaces defined in Domain/Application.
- **Cross-domain** calls MUST go through a port interface, never by importing another
  domain's repository or aggregate directly.

---

## 5. Naming Conventions

### Files and Folders
| Artifact | Convention | Example |
|---|---|---|
| Folder | `kebab-case` | `value-objects/`, `domain-services/` |
| Entity file | `PascalCase.entity.ts` | `Trade.entity.ts` |
| Value object | `PascalCase.vo.ts` | `Money.vo.ts` |
| Domain event | `PascalCase.event.ts` | `TradeCompleted.event.ts` |
| Domain exception | `PascalCase.exception.ts` | `InsufficientFundsException.ts` |
| Repository interface | `I<Name>Repository.ts` | `ITradeRepository.ts` |
| Application service | `<Name>Service.ts` | `TradeApplicationService.ts` |
| DTO | `<Name>[Request|Response]Dto.ts` | `CreateTradeRequestDto.ts` |
| Command | `<Action><Noun>Command.ts` | `ExecuteTradeCommand.ts` |
| Query | `Get<Noun>Query.ts` | `GetTradeByIdQuery.ts` |
| Controller | `<Name>Controller.ts` | `TradeController.ts` |
| Port interface | `I<Name>Port.ts` | `IWalletPort.ts` |
| Enum | `PascalCase.enum.ts` | `TradeStatus.enum.ts` |

### Classes and Identifiers
| Artifact | Convention | Example |
|---|---|---|
| Class | `PascalCase` | `TradeApplicationService` |
| Interface | `I` prefix + `PascalCase` | `ITradeRepository` |
| Enum | `PascalCase` | `TradeStatus` |
| Enum value | `SCREAMING_SNAKE_CASE` | `PENDING_PAYMENT` |
| Method | `camelCase`, verb-first | `executeTradeById()` |
| Private field | `_camelCase` | `_status` |
| Constant | `SCREAMING_SNAKE_CASE` | `MAX_TRADE_AMOUNT` |

### Domain Events
Pattern: `<Domain><Noun><PastTenseVerb>`

| Good | Bad |
|---|---|
| `TradeCompleted` | `TradeComplete` |
| `WalletDebited` | `DebitWallet` |
| `PaymentFailed` | `FailedPayment` |
| `NotificationSent` | `SendNotification` |
| `RiskFlagRaised` | `RiskFlag` |

---

## 6. Event Naming Guideline

Events are facts — something that already happened. Name them accordingly.

### Format
```
<BoundedContext>.<EntityOrAggregate>.<PastTenseVerb>
```

### Examples by Domain
```
trade.trade.completed
trade.trade.cancelled
trade.offer.created
trade.offer.expired
wallet.balance.debited
wallet.balance.credited
wallet.wallet.frozen
payment.payment.initiated
payment.payment.succeeded
payment.payment.failed
payment.refund.issued
risk.flag.raised
risk.flag.resolved
notification.notification.sent
notification.notification.failed
```

### Rules
1. Always **past tense** — events represent facts, not commands.
2. Use **dot-separated** namespacing: `<domain>.<entity>.<verb>`.
3. Never use verbs like `process`, `handle`, `trigger` — they sound like commands.
4. Event payload must be **immutable** and contain enough data to reconstruct the fact
   without querying the database (include entity IDs, relevant scalar values, timestamp).
5. Events must carry a `correlationId` to enable cross-domain trace linking.
6. Versioning: if an event schema changes in a breaking way, bump the version suffix:
   `trade.trade.completed.v2`.

---

## 7. State Machine Placement

- **Aggregate state transitions** live in the **Domain layer** on the aggregate root.
- State transition methods (e.g. `trade.complete()`) must enforce valid transitions and
  raise a domain exception for illegal ones.
- **Persistence of state** lives in the **Infrastructure layer** (repository).
- **Orchestration of transitions** lives in the **Application layer** (service/use-case).
- The Application layer never mutates state directly — it calls domain methods and then
  persists via repository.

See `STATE_GUIDELINES.md` for full state machine conventions.
