import { AppError } from './AppError';

/**
 * Base class for all domain-layer exceptions.
 *
 * Raised when a business invariant or rule is violated **inside** an aggregate
 * or domain service. These are expected, named failure cases — not bugs.
 *
 * ─── When to raise a DomainException ─────────────────────────────────────────
 *
 *   - An aggregate method is called with arguments that violate a business rule
 *     (e.g. debiting more than the available balance)
 *   - An aggregate receives a state-transition command that is illegal from its
 *     current state (e.g. completing a trade that is not yet in escrow)
 *   - A value object factory receives an invalid value (e.g. negative Money amount)
 *
 * ─── Where they propagate ─────────────────────────────────────────────────────
 *
 *   Domain layer  →  raises DomainException
 *   Application layer  →  catches it, wraps in Result.fail(), or lets bubble up
 *   Global error handler  →  maps to HTTP 422 (or overridden httpStatus)
 *
 * ─── Naming convention ────────────────────────────────────────────────────────
 *
 *   File:  <PascalCase>Exception.ts   e.g. InsufficientFundsException.ts
 *   Class: <PascalCase>Exception      e.g. InsufficientFundsException
 *   Code:  SCREAMING_SNAKE_CASE       e.g. 'INSUFFICIENT_FUNDS'
 *
 * Domain-specific exceptions live in `<domain>/domain/exceptions/`.
 * The shared exceptions below cover cross-cutting patterns only.
 *
 * @example
 * // Define a domain-specific exception:
 * export class InsufficientFundsException extends DomainException {
 *   readonly code = 'INSUFFICIENT_FUNDS';
 *
 *   constructor(walletId: string, required: number, available: number) {
 *     super(
 *       `Wallet "${walletId}" has insufficient funds. ` +
 *       `Required: ${required}, available: ${available}.`
 *     );
 *   }
 * }
 *
 * // Raise from inside an aggregate:
 * debit(amount: Money): void {
 *   if (amount.gt(this._balance)) {
 *     throw new InsufficientFundsException(
 *       String(this.id), amount.amount, this._balance.amount
 *     );
 *   }
 *   this._balance = this._balance.subtract(amount);
 *   this.addDomainEvent(new WalletDebited({ ... }));
 * }
 */
export abstract class DomainException extends AppError {
  readonly httpStatus: number = 422;
}

// ─────────────────────────────────────────────────────────────────────────────
// Concrete shared domain exceptions.
// Keep this list to patterns that appear across ALL domains.
// Domain-specific exceptions belong in <domain>/domain/exceptions/.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Raised when an aggregate receives a state-transition command that is not
 * permitted from its current state.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * The application layer should surface the message directly to the caller —
 * it is always human-readable and safe to expose.
 *
 * @example
 * // Inside Trade.complete():
 * if (this._status !== TradeStatus.IN_ESCROW) {
 *   throw new InvalidStateTransitionException(
 *     'Trade',
 *     this._status,         // e.g. 'PENDING'
 *     TradeStatus.COMPLETED // 'COMPLETED'
 *   );
 * }
 *
 * // Produces message:
 * // 'Trade: transition from "PENDING" to "COMPLETED" is not permitted.'
 */
export class InvalidStateTransitionException extends DomainException {
  readonly code = 'INVALID_STATE_TRANSITION';

  /** The state the aggregate was in when the illegal transition was attempted. */
  readonly fromState: string;

  /** The state that was illegally requested. */
  readonly toState: string;

  constructor(entity: string, from: string, to: string) {
    super(`${entity}: transition from "${from}" to "${to}" is not permitted.`);
    this.fromState = from;
    this.toState = to;
  }
}

/**
 * Raised when an entity cannot be operated on in its current state,
 * for reasons other than an invalid state transition.
 *
 * HTTP 422 Unprocessable Entity.
 *
 * @example
 * // Prevent debiting a frozen wallet:
 * if (this._status === WalletStatus.FROZEN) {
 *   throw new EntityNotOperableException(
 *     'Wallet',
 *     'wallet is frozen — contact support to unfreeze'
 *   );
 * }
 *
 * // Produces message:
 * // 'Wallet cannot be operated on: wallet is frozen — contact support to unfreeze'
 */
export class EntityNotOperableException extends DomainException {
  readonly code = 'ENTITY_NOT_OPERABLE';

  constructor(entity: string, reason: string) {
    super(`${entity} cannot be operated on: ${reason}`);
  }
}

/**
 * Raised when two concurrent writes to the same aggregate conflict due to
 * optimistic locking (version mismatch).
 *
 * HTTP 409 Conflict.
 *
 * The caller (application service) should catch this and retry the operation
 * from a fresh load. After N retries, surface as a 409 to the HTTP client.
 *
 * Enabled by the `version` field on every aggregate and an `AND version = ?`
 * clause in the UPDATE statement inside the repository implementation.
 *
 * @example
 * // In a repository implementation:
 * const rowsAffected = await db('wallets')
 *   .where({ id: wallet.id.value, version: wallet.version })
 *   .update({ balance: ..., version: wallet.version + 1 });
 *
 * if (rowsAffected === 0) {
 *   throw new ConcurrencyConflictException('Wallet', String(wallet.id));
 * }
 *
 * // Application service retry pattern:
 * for (let attempt = 0; attempt < 3; attempt++) {
 *   try {
 *     const wallet = await this._walletRepo.findById(id);
 *     wallet.debit(amount);
 *     await this._walletRepo.save(wallet);
 *     break;
 *   } catch (err) {
 *     if (!(err instanceof ConcurrencyConflictException) || attempt === 2) throw err;
 *   }
 * }
 */
export class ConcurrencyConflictException extends DomainException {
  readonly code = 'CONCURRENCY_CONFLICT';
  readonly httpStatus = 409;

  constructor(entity: string, id: string) {
    super(
      `Concurrency conflict on ${entity} (id: "${id}"). ` +
        'The record was modified by another request — please retry.',
    );
  }
}

/**
 * Raised when a value object or domain entity receives input that violates
 * a fundamental structural invariant (e.g. negative money, empty ID).
 *
 * HTTP 422 Unprocessable Entity.
 *
 * Distinct from ValidationException (application layer) — this fires when
 * invalid data has already passed the HTTP boundary and reaches a domain
 * constructor or factory method. Indicates a gap in upstream validation.
 *
 * @example
 * // In a Money value object:
 * static of(amount: number, currency: string): Money {
 *   if (amount < 0) {
 *     throw new DomainInvariantException('Money', 'amount must be non-negative');
 *   }
 *   return new Money({ amount, currency });
 * }
 *
 * // Produces message:
 * // 'Money invariant violated: amount must be non-negative'
 */
export class DomainInvariantException extends DomainException {
  readonly code = 'DOMAIN_INVARIANT_VIOLATED';

  constructor(valueObject: string, reason: string) {
    super(`${valueObject} invariant violated: ${reason}`);
  }
}
