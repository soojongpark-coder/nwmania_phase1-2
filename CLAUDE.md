# CLAUDE.md — Itemmania Backend Onboarding Guide

## Quick Start

```bash
# Prerequisites: Node.js >= 20.0.0, npm
cp .env.example .env          # configure environment variables
npm install                    # install dependencies
npm run dev                    # start dev server (ts-node-dev, hot reload)
```

The server starts at `http://localhost:${APP_PORT}` (default 3000).
Phase 1 uses in-memory repositories — no database setup required for local development.

## Build & Test Commands

| Command | What it does |
|---------|-------------|
| `npm run dev` | Start dev server with hot reload (`ts-node-dev --respawn --transpile-only`) |
| `npm run build` | Compile TypeScript to `dist/` using `tsconfig.build.json` |
| `npm start` | Run compiled output (`node dist/main.js`) |
| `npm test` | Run Jest test suite (`--passWithNoTests`) |
| `npm run test:watch` | Run tests in watch mode |
| `npm run test:coverage` | Run tests with coverage report (excludes `main.ts`) |
| `npm run lint` | Run ESLint on `src/**/*.ts` |
| `npm run typecheck` | Type-check without emitting (`tsc --noEmit`) |

## Project Structure

```
src/
├── main.ts                        # Entry point: env validation, Express bootstrap, graceful shutdown
├── app.ts                         # App factory: middleware wiring, route registration, DI container
├── shared/                        # Shared kernel (base classes, interfaces, utilities)
│   ├── domain/
│   │   ├── base/                  # Entity, AggregateRoot, ValueObject base classes
│   │   ├── exceptions/            # AppError hierarchy (Domain/Application/Infrastructure)
│   │   └── result/                # Result<T,E> monad for use-case return values
│   ├── application/
│   │   └── interfaces/            # IUseCase, IQueryHandler contracts
│   ├── infrastructure/
│   │   └── events/                # InProcessEventBus (Phase 1)
│   └── http/                      # ApiResponse envelope type
│
├── domains/                       # Bounded contexts (7 domains)
│   ├── trade/                     # Trade lifecycle (PENDING → COMPLETED/CANCELLED)
│   ├── wallet/                    # User balances, holds, ledger, reservations
│   ├── payment/                   # Payment gateway abstraction (Mileage, External PG)
│   ├── risk/                      # Risk scoring, rules engine, decision logging
│   ├── notification/              # SMS, Biztalk, email dispatch
│   ├── listing/                   # Item listings, search, account verification
│   └── dispute/                   # Trade dispute resolution
│
├── application/                   # Cross-domain orchestration
│   ├── use-cases/                 # InitiateBuyRequest, ProcessPayment, CompleteTrade, CancelTrade
│   ├── services/                  # Orchestration services (completion, cancellation)
│   ├── adapters/                  # Port adapters (WalletPaymentPortAdapter)
│   ├── handlers/                  # Event-driven handlers (notifications on trade events)
│   ├── http/                      # Cross-domain route registration
│   └── admin/                     # Admin read services and controllers
│
├── infrastructure/                # Cross-cutting infrastructure
│   ├── http/                      # Root router, middleware (errorHandler, requestContext, requestLogger)
│   ├── config/                    # AppConfig, env.ts (Zod-validated), DatabaseConfig
│   ├── context/                   # RequestContext (AsyncLocalStorage-based correlation tracking)
│   ├── database/                  # DatabaseRegistry (per-domain Knex connection pools)
│   ├── health/                    # HealthService, HealthController (/health, /health/ready)
│   ├── feature-flags/             # EnvFeatureFlagService (6 runtime-toggleable flags)
│   ├── logging/                   # Pino logger factory, ErrorLogger
│   └── di/                        # DI containers (InMemoryContainer, AppContainer)
│
└── query/                         # CQRS read models (Phase 2+)
```

### Per-Domain Structure

Each domain follows the same layered layout:

```
<domain>/
├── domain/                        # Pure business rules — NO framework dependencies
│   ├── entities/                  # Aggregate roots and entities
│   ├── value-objects/             # Immutable, self-validating value types
│   ├── enums/                     # Domain enumerations
│   ├── events/                    # Domain events (immutable facts)
│   ├── exceptions/                # Domain-specific exception types
│   ├── repository/                # Repository INTERFACES only
│   └── services/                  # Stateless domain services
├── application/                   # Orchestration
│   ├── commands/                  # Write operation DTOs
│   ├── queries/                   # Read operation DTOs
│   ├── dtos/                      # Request/Response DTOs with Zod schemas
│   ├── services/                  # Application services (use cases)
│   └── ports/                     # Outbound port interfaces (cross-domain)
└── infrastructure/                # Adapters
    ├── persistence/               # Concrete repository implementations
    ├── http/                      # Controllers and routers
    └── messaging/                 # Event publishers and subscribers
```

## Architecture Rules

**Pattern:** Clean Architecture + Domain-Driven Design, structured as a modular monolith.

**Dependency direction (strict, never reversed):**
```
Infrastructure → Application → Domain → Shared Kernel
```

- **Domain layer** is pure TypeScript. No Express, no Knex, no external framework imports.
- **Cross-domain communication** is through port interfaces only (`IWalletPort`, `IPaymentPort`). Never import directly from another domain.
- **Domain events** are the primary integration mechanism. Format: `<domain>.<entity>.<past-tense-verb>` (e.g., `trade.trade.completed`).
- **Aggregates** collect events internally; the application layer publishes them after successful persistence.

## Code Style Conventions

### TypeScript

- **Strict mode** enabled (`strict: true` in tsconfig)
- **Target:** ES2022, **Module:** CommonJS
- **No unused locals or parameters** (enforced by compiler in production builds, relaxed in tests)
- **Path aliases:** `@shared/*`, `@infrastructure/*`, `@domains/*`

### Naming

| Artifact | Convention | Example |
|----------|-----------|---------|
| Folders | kebab-case | `value-objects/`, `domain-services/` |
| Entities | `PascalCase.entity.ts` | `Trade.entity.ts` |
| Value Objects | `PascalCase.vo.ts` | `Money.vo.ts` |
| Domain Events | `PascalCase.event.ts` | `TradeCompleted.event.ts` |
| Repository Interfaces | `I<Name>Repository.ts` | `ITradeRepository.ts` |
| Application Services | `<Name>Service.ts` | `TradeApplicationService.ts` |
| DTOs | `<Name>[Request|Response]Dto.ts` | `CreateTradeRequestDto.ts` |
| Port Interfaces | `I<Name>Port.ts` | `IWalletPort.ts` |
| Enums | `PascalCase.enum.ts` | `TradeStatus.enum.ts` |
| Tests | `<Name>.spec.ts` | `Trade.entity.spec.ts` |

### Validation

- **Zod** for request validation (not class-validator)
- Schemas defined alongside DTOs: `CreateTradeRequestSchema`
- Controllers call `.safeParse()` and throw `ValidationException` with field-level details on failure
- Business rules validated in domain layer, not in schemas

### Error Handling

Three-tier exception hierarchy:
- **DomainException** (422) — business rule violations inside aggregates
- **ApplicationException** (400/404/409/403/401/429/503) — use-case level failures
- **InfrastructureException** (500) — external system failures

Use `Result<T, E>` in application layer for expected failures. Throw only for infrastructure/unexpected errors. The global `errorHandler` middleware catches everything and never exposes stack traces.

### State Machines

- Transition methods live on the aggregate (e.g., `trade.enterEscrow()`)
- Guard methods validate preconditions before transitioning
- Each transition raises a domain event
- Version field on all aggregates for optimistic concurrency control

### Money & Financial Operations

- All monetary values are **integers in the smallest currency unit** (e.g., cents for USD, won for KRW)
- The `Money` value object enforces non-negative amounts and currency-safe arithmetic
- Wallet balance tracks `available` and `reserved` separately; `total = available + reserved`
- Reservations follow a hold-settle-release pattern with idempotency

## Environment Variables

See `.env.example` for the full list. Key groups:

- **App:** `NODE_ENV`, `APP_PORT` (default 3000), `APP_VERSION`
- **Logging:** `LOG_LEVEL` (default `info`), `LOG_PRETTY` (default `true` in dev)
- **Database (x3):** Separate connections for Trade, Wallet, Payment domains — each with `HOST`, `PORT`, `NAME`, `SCHEMA`, `USER`, `PASSWORD`, `POOL_MIN`, `POOL_MAX`
- **Feature flags:** `FF_TRADE_ESCROW_ENABLED`, `FF_WALLET_HOLD_ENABLED`, `FF_PAYMENT_STRIPE_ENABLED`, `FF_RISK_AUTO_SUSPEND_ENABLED`, `FF_NOTIFICATION_EMAIL_ENABLED`, `FF_NOTIFICATION_PUSH_ENABLED`

All environment variables are validated at startup via Zod. The server will not start with invalid configuration.

## Testing

- **Framework:** Jest with `ts-jest` preset
- **Test files:** `*.spec.ts` (co-located with source)
- **Coverage:** ~140 test files, 5,100+ test cases, 6,100+ assertions
- **Phase 1 repositories:** In-memory implementations with deep cloning and optimistic locking — no database needed for tests
- **Test naming:** `describe('<ClassName>')` → `describe('<methodName>')` → `it('should <behavior>')`

## Key Documents

| File | Purpose |
|------|---------|
| `ARCHITECTURE.md` | Layer rules, dependency direction, event patterns |
| `CODING_RULES.md` | Detailed coding standards (domain, application, infrastructure, testing, security, performance) |
| `DOMAIN_BOUNDARIES.md` | Bounded context definitions, prohibited couplings, anti-corruption layers |
| `STATE_GUIDELINES.md` | State machine definitions for Trade, Wallet, Payment, Risk, Notification |
| `API_DOCS.md` | Full endpoint reference with request/response schemas and entity relationships |
| `.env.example` | Environment variable template with defaults |

## Phase Overview

- **Phase 1 (current):** In-memory repositories, stub external PG, no auth middleware, InProcessEventBus
- **Phase 2 (planned):** Knex-backed repositories, real PG integration (Toss, KakaoPay), JWT auth, webhook handling, Kafka event bus
- **Phase 3 (planned):** Listing extensions, search adapters, advanced risk rules, stabilization
