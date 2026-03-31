import { AppError } from './AppError';

/**
 * Base class for infrastructure-layer exceptions.
 *
 * Raised when an external system (database, message broker, PSP, email
 * provider, etc.) behaves unexpectedly. These are unrecoverable at the
 * request level — they map to HTTP 500 and are logged at ERROR level.
 *
 * ─── Key rule ─────────────────────────────────────────────────────────────────
 *
 *   Infrastructure exceptions MUST NOT escape the infrastructure layer.
 *   Repository and adapter implementations catch raw driver errors and
 *   re-throw as the appropriate InfrastructureException subclass.
 *   This prevents ORM/driver internals from leaking into application code.
 *
 * ─── What NOT to use this for ─────────────────────────────────────────────────
 *
 *   - Business rule violations → use DomainException
 *   - Expected failure paths   → use ApplicationException + Result.fail()
 *   - Configuration errors     → let them crash at startup (fail fast)
 *
 * ─── Client exposure ──────────────────────────────────────────────────────────
 *
 *   The global error handler NEVER forwards infrastructure error messages to
 *   clients. The client receives only:
 *   { "code": "INTERNAL_SERVER_ERROR", "message": "An unexpected error occurred." }
 *
 * @example
 * // In a repository implementation — translate driver errors:
 * async save(wallet: Wallet): Promise<void> {
 *   try {
 *     await this._db('wallets').insert(WalletMapper.toPersistence(wallet));
 *   } catch (err) {
 *     throw new DatabaseException('wallets.insert', err as Error);
 *   }
 * }
 */
export abstract class InfrastructureException extends AppError {
  readonly httpStatus = 500;
}

// ─────────────────────────────────────────────────────────────────────────────
// Concrete shared infrastructure exceptions.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A database read or write operation failed.
 *
 * HTTP 500 Internal Server Error.
 *
 * Always wraps the original driver error as `cause` so the stack trace
 * chain is preserved in the logs.
 *
 * @example
 * // Wrap a knex/pg error:
 * try {
 *   await db('trades').where({ id }).update({ status });
 * } catch (err) {
 *   throw new DatabaseException('trades.update', err as Error);
 * }
 *
 * // Produces message: 'Database operation failed: trades.update'
 * // The original driver error is visible in the chained stack trace.
 */
export class DatabaseException extends InfrastructureException {
  readonly code = 'DATABASE_ERROR';

  /**
   * @param operation - A short descriptor of the failing operation.
   *                    Use the format `<table>.<action>` e.g. `trades.insert`.
   * @param cause     - The original driver error (preserves stack chain).
   */
  constructor(operation: string, cause?: Error) {
    super(`Database operation failed: ${operation}`, cause);
  }
}

/**
 * An outbound HTTP call to an external service failed.
 *
 * HTTP 500 Internal Server Error.
 *
 * Use this for PSP webhooks, email providers, SMS gateways, and any other
 * third-party HTTP dependency. Wrap the original network error as `cause`.
 *
 * @example
 * // Wrap a failed Stripe API call:
 * try {
 *   await stripe.paymentIntents.create({ ... });
 * } catch (err) {
 *   throw new ExternalServiceException('Stripe', err as Error);
 * }
 *
 * // Produces message: 'External service "Stripe" returned an error.'
 */
export class ExternalServiceException extends InfrastructureException {
  readonly code = 'EXTERNAL_SERVICE_ERROR';

  /**
   * @param service - Human-readable service name. e.g. 'Stripe', 'SendGrid'.
   * @param cause   - The original network/API error.
   */
  constructor(service: string, cause?: Error) {
    super(`External service "${service}" returned an error.`, cause);
  }
}

/**
 * The event bus failed to publish or deliver an event.
 *
 * HTTP 500 Internal Server Error.
 *
 * This is a critical failure — domain events that cannot be published will
 * break downstream domain consistency. The global error handler logs this
 * at FATAL level and triggers an alert.
 *
 * @example
 * // In an event publisher:
 * try {
 *   await this._kafka.send({ topic: event.eventType, messages: [...] });
 * } catch (err) {
 *   throw new EventBusException(event.eventType, err as Error);
 * }
 *
 * // Produces message: 'Event bus failure for event type "trade.trade.completed".'
 */
export class EventBusException extends InfrastructureException {
  readonly code = 'EVENT_BUS_ERROR';

  constructor(eventType: string, cause?: Error) {
    super(`Event bus failure for event type "${eventType}".`, cause);
  }
}

/**
 * A serialization or deserialization operation failed.
 *
 * HTTP 500 Internal Server Error.
 *
 * Raised when a domain entity cannot be mapped to/from its persistence
 * representation, or when an incoming event payload cannot be parsed.
 *
 * @example
 * // In a mapper:
 * static toDomain(row: WalletRow): Wallet {
 *   if (!row.id || !row.balance) {
 *     throw new SerializationException(
 *       'WalletMapper.toDomain',
 *       `Missing required fields on row id="${row.id}"`
 *     );
 *   }
 *   return new Wallet({ ... });
 * }
 */
export class SerializationException extends InfrastructureException {
  readonly code = 'SERIALIZATION_ERROR';

  /**
   * @param context - Which mapper/serializer was operating. e.g. 'WalletMapper.toDomain'.
   * @param detail  - What was missing or malformed.
   */
  constructor(context: string, detail: string) {
    super(`Serialization error in ${context}: ${detail}`);
  }
}
