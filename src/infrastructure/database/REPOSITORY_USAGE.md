# Database Layer — Repository Usage Guide

This document shows how domain repository implementations consume
the database infrastructure. Read this before writing your first repository.

---

## 1. What a repository receives

Repositories receive a plain **`Knex`** instance — not `DatabaseRegistry`,
not `KnexConnection`. This keeps repository code decoupled from the
infrastructure wrapper and easy to unit-test.

```typescript
import { Knex } from 'knex';

export class TradeRepository implements ITradeRepository {
  constructor(private readonly _db: Knex) {}
}
```

---

## 2. How the Knex instance is wired in

In `app.ts` (or a future DI container), the registry hands out the instance:

```typescript
const registry  = new DatabaseRegistry(appConfig.database);
const tradeRepo = new TradeRepository(registry.forDomain('trade'));
```

The `trade` Knex instance has `searchPath = ['trade', 'public']`, so every
query automatically targets the `trade` schema — no table prefixing needed.

---

## 3. Schema isolation at a glance

| Domain  | env var `DB_*_SCHEMA` | Effective table reference |
|---------|----------------------|--------------------------|
| Trade   | `trade`              | `trade.trades`           |
| Wallet  | `wallet`             | `wallet.wallets`         |
| Payment | `payment`            | `payment.payments`       |

When you write `this._db('trades').select(...)`, Knex resolves it as
`SELECT * FROM trade.trades` — the schema prefix is applied transparently.

---

## 4. Repository implementation patterns

### 4.1 Find by ID

```typescript
async findById(id: string): Promise<Trade | undefined> {
  const row = await this._db('trades').where({ id }).first();
  if (!row) return undefined;
  return TradeMapper.toDomain(row);  // never return raw DB rows
}
```

### 4.2 Insert / upsert (with optimistic concurrency)

```typescript
async save(trade: Trade): Promise<void> {
  const row = TradeMapper.toPersistence(trade);

  if (trade.version === 0) {
    // New entity — straight insert.
    await this._db('trades').insert(row);
    return;
  }

  // Existing entity — update only if the version matches.
  const affected = await this._db('trades')
    .where({ id: row.id, version: trade.version })
    .update({ ...row, version: trade.version + 1 });

  if (affected === 0) {
    // Another request modified the row between our load and save.
    throw new ConcurrencyConflictException('Trade', String(trade.id));
  }
}
```

### 4.3 Transactions

Wrap multi-table operations in a transaction to keep the aggregate consistent.

```typescript
async saveWithItems(trade: Trade): Promise<void> {
  await this._db.transaction(async (trx) => {
    const tradeRow = TradeMapper.toPersistence(trade);
    await trx('trades').insert(tradeRow);

    const itemRows = trade.items.map(TradeItemMapper.toPersistence);
    await trx('trade_items').insert(itemRows);
  });
}
```

### 4.4 Health-check query (used by KnexConnection)

```typescript
// Already built into KnexConnection.healthCheck():
await this._db.raw('SELECT 1');
```

---

## 5. What NOT to do in repositories

| Anti-pattern | Why |
|---|---|
| `import { DatabaseRegistry }` inside a repository | Couples repository to the infrastructure wrapper; makes testing harder |
| Cross-domain query: `tradeDb('wallets')` | Violates schema isolation and domain boundaries |
| Returning raw DB row objects | Leaks persistence model to callers; use mappers |
| Business logic inside a repository | Repositories only translate; logic belongs in the domain layer |
| `SELECT *` in production queries | Select only columns you need to avoid silent schema changes |

---

## 6. Environment variables quick reference

Copy from `.env.example`. All three domain blocks follow the same pattern:

```
DB_<DOMAIN>_HOST=localhost
DB_<DOMAIN>_PORT=5432
DB_<DOMAIN>_NAME=itemmania        # database name (shared in dev)
DB_<DOMAIN>_SCHEMA=<domain>       # e.g. trade / wallet / payment
DB_<DOMAIN>_USER=<domain>_user
DB_<DOMAIN>_PASSWORD=<secret>
DB_<DOMAIN>_SSL=false             # set true in production
DB_<DOMAIN>_POOL_MIN=2
DB_<DOMAIN>_POOL_MAX=10
```
