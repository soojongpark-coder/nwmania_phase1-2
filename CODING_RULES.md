# Itemmania Backend — Coding Rules

## 1. General Principles

1. **Clarity over cleverness.** Code is read far more than it is written. Prefer explicit,
   readable code over terse or clever constructs.
2. **Fail fast, fail loudly.** Invalid state must be rejected at the point of entry —
   domain constructors, value object factories, or application service boundaries.
3. **No silent failures.** Every error path must be explicit. Avoid swallowing exceptions.
4. **One responsibility per class.** If a class needs a conjunction in its description
   ("it does X _and_ Y"), split it.
5. **Depend on abstractions.** High-level modules must depend on interfaces, not concrete
   implementations. Wire concretions only in the DI container (main.ts / module files).

---

## 2. Domain Layer Rules

### 2.1 Entities
- Entities extend `BaseEntity` (from shared kernel). They have an identity (`id`).
- All mutation methods are on the entity — no external setters on aggregate state.
- Entities raise domain events internally. Events are collected on the aggregate root
  and dispatched by the application layer after persistence.
- Constructors must produce a valid entity or throw a `DomainException`. There must be
  no "half-constructed" entities.
- Use **static factory methods** (`Trade.create(...)`) for complex creation logic.
  Keep constructors private where applicable.

```typescript
// Good
export class Trade extends AggregateRoot {
  private _status: TradeStatus;

  static create(props: CreateTradeProps): Trade { ... }

  complete(): void {
    if (this._status !== TradeStatus.IN_ESCROW) {
      throw new InvalidTradeTransitionException(this._status, TradeStatus.COMPLETED);
    }
    this._status = TradeStatus.COMPLETED;
    this.addDomainEvent(new TradeCompleted({ tradeId: this.id, ... }));
  }
}

// Bad — external mutation, no validation
trade.status = 'completed';
```

### 2.2 Value Objects
- Value objects extend `ValueObject<T>`. They are **immutable**.
- Equality is by value, not reference.
- Factory methods (`Money.of(amount, currency)`) validate inputs and throw on invalid
  values. Never expose a public constructor that can produce invalid state.
- Value objects have no identity. They do not raise events.

```typescript
// Good
export class Money extends ValueObject<{ amount: number; currency: string }> {
  static of(amount: number, currency: string): Money {
    if (amount < 0) throw new DomainException('Money amount cannot be negative');
    if (!SUPPORTED_CURRENCIES.includes(currency)) throw new DomainException(`Unsupported currency: ${currency}`);
    return new Money({ amount, currency });
  }
  get amount(): number { return this.props.amount; }
  get currency(): string { return this.props.currency; }
  add(other: Money): Money { ... }
}
```

### 2.3 Domain Events
- Domain events are immutable data records (plain objects or simple classes).
- They carry all data needed to describe the fact — no lazy-loading.
- Include: `eventId` (UUID), `occurredAt` (ISO timestamp), `correlationId`, and the
  relevant domain payload.
- Events must NOT contain aggregate instances — only scalar values and IDs.

### 2.4 Domain Exceptions
- All domain exceptions extend `DomainException` (from shared kernel).
- Use specific, named exception classes — never throw raw `new Error('...')` from the
  domain layer.
- Exception message must be human-readable and describe the violated business rule.

```typescript
// Good
throw new InsufficientFundsException(walletId, required, available);

// Bad
throw new Error('not enough money');
```

### 2.5 Repository Interfaces
- Interfaces live in the **domain layer**: `<domain>/domain/repository/`.
- Interfaces must be minimal — only the operations the domain actually needs.
- Never expose ORM-specific types (QueryBuilder, EntityManager) through a repository
  interface.
- Standard methods: `findById`, `findAll`, `save`, `delete` — extend as needed.

---

## 3. Application Layer Rules

### 3.1 Application Services
- Application services orchestrate domain operations. They:
  1. Load aggregates via repository interfaces
  2. Call domain methods
  3. Persist changes via repository
  4. Dispatch domain events via event bus
- They must NOT contain business logic. If you find yourself making decisions about
  domain rules in an application service, move that logic to the domain.
- Application services accept and return **DTOs only** — never expose domain entities
  at the application boundary.

### 3.2 Commands and Queries (CQRS-lite)
- **Commands** change state: named `<Action><Noun>Command` (e.g. `ExecuteTradeCommand`).
- **Queries** read state: named `Get<Noun>Query` (e.g. `GetTradeByIdQuery`).
- Commands return `Result<void, DomainError>` or a minimal confirmation DTO.
- Queries return `Result<ResponseDto, QueryError>`.
- Application services implement `IUseCase<TCommand, TResult>` or
  `IQueryHandler<TQuery, TResult>` from the shared kernel.

### 3.3 Result Type
- The application layer uses `Result<T, E>` instead of throwing exceptions for expected
  failure cases (e.g. not found, validation failure).
- Throw (and let global error handler catch) only for unexpected/infrastructure errors.
- Always unwrap `Result` at the controller level and map to appropriate HTTP status.

```typescript
// Good — application service
async execute(cmd: CreateTradeCommand): Promise<Result<TradeDto, TradeError>> {
  const seller = await this._userPort.findById(cmd.sellerId);
  if (!seller) return Result.fail(new UserNotFoundError(cmd.sellerId));
  ...
  return Result.ok(TradeMapper.toDto(trade));
}

// Bad — throwing from application layer for expected failures
if (!seller) throw new Error('User not found');
```

### 3.4 Port Interfaces
- **Driven ports** (outbound): defined in `<domain>/application/ports/driven/`.
  These are what the domain needs from external systems (other domains or services).
- **Driving ports** (inbound): define the use-case interface that the HTTP layer calls.
  Named `I<Name>Port.ts` and implemented by the application service.

---

## 4. Infrastructure Layer Rules

### 4.1 Repository Implementations
- Implement only the repository interface defined in the domain layer.
- Use mappers (`<Entity>Mapper`) to translate between ORM models and domain entities.
  Never expose ORM models outside the infrastructure layer.
- Handle database-specific exceptions here and translate to domain/application exceptions.

### 4.2 Controllers
- Controllers are thin. Their only responsibilities:
  1. Parse and validate the HTTP request (using a validator/schema)
  2. Map the validated input to a Command or Query DTO
  3. Call the application service / use-case
  4. Map the Result to an HTTP response
- No business logic. No direct repository calls. No domain model references.

### 4.3 Mappers
- A mapper class handles transformation in both directions:
  - Domain entity → persistence model
  - Persistence model → domain entity
  - Domain entity → response DTO
- Mappers are stateless static-method classes or pure functions.

### 4.4 Event Publishers / Subscribers
- Publishers live in infrastructure and listen for events collected on aggregates
  after a successful transaction, then push to the event bus.
- Subscribers (handlers) receive events from the bus and invoke application services
  or commands. They must be idempotent — the same event delivered twice must not
  cause duplicate side effects.

---

## 5. Testing Rules

### 5.1 Test Types
| Layer | Test Type | Tools |
|---|---|---|
| Domain | Unit tests | Jest / Vitest — no mocks needed |
| Application | Unit tests | Mock ports and repositories |
| Infrastructure | Integration tests | Real DB (test container or SQLite) |
| API | E2E tests | Supertest against running app |

### 5.2 Domain Tests
- Domain tests must have zero external dependencies — no DB, no HTTP, no DI container.
- Test every valid and invalid state transition on aggregates.
- Test value object creation: valid inputs, boundary values, and rejection of invalid inputs.
- Assert that the correct domain events are raised after each state-changing operation.

### 5.3 Application Service Tests
- Mock all ports and repository interfaces.
- Test the happy path and each distinct failure path.
- Do not test domain logic here — trust the domain layer tests.

### 5.4 Naming
```
<subject>.<scenario>.<expected-outcome>.spec.ts

// Examples
Trade.complete.when-not-in-escrow.throws-invalid-transition.spec.ts
Money.of.when-negative-amount.throws-domain-exception.spec.ts
CreateTradeService.execute.when-seller-not-found.returns-failure.spec.ts
```

### 5.5 Test Data
- Use builder or factory helper functions to construct test entities. Avoid spreading
  hard-coded raw objects across many tests.
- Never share mutable state between tests.

---

## 6. Error Handling

### Error Hierarchy
```
Error
└── AppError (base, shared kernel)
    ├── DomainException       — business rule violations
    │   ├── InvalidTradeTransitionException
    │   ├── InsufficientFundsException
    │   └── ...
    ├── ApplicationException  — use-case level failures
    │   ├── UserNotFoundError
    │   └── ...
    └── InfrastructureException — DB, network, provider failures
```

### Handling Locations
| Error type | Where to handle |
|---|---|
| `DomainException` | Caught by application layer, wrapped in `Result.fail` |
| `ApplicationException` | Returned as `Result.fail` |
| `InfrastructureException` | Caught by global error filter, mapped to 500 |
| Unexpected exceptions | Caught by global error filter, logged, mapped to 500 |

---

## 7. Security Rules

1. **Never log PII** (email, name, phone, payment details) in plain text. Use redaction
   helpers for log output.
2. **Never trust external input.** All incoming data (HTTP, webhooks, events from external
   systems) must be validated and sanitised at the infrastructure boundary.
3. **Repository interfaces do not expose raw SQL.** Use parameterised queries only.
4. **Secrets are environment variables.** No credentials in source code or config files
   committed to version control.
5. **Idempotency keys** are required on all payment-initiating endpoints.

---

## 8. Performance Rules

1. Avoid N+1 queries. Use eager loading or batching at the repository level.
2. Domain events are dispatched **after** the database transaction commits — not inside it.
3. Heavy external calls (PSP, email provider) happen in background jobs or event handlers,
   not in the synchronous request path where avoidable.
4. Aggregates should be small and focused. An aggregate that needs to load hundreds of
   child entities is a design smell — reconsider boundaries.
