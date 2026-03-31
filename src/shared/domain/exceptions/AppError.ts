/**
 * Root of the application error hierarchy.
 *
 * All custom errors extend AppError so they can be reliably identified
 * in the global error handler via `instanceof AppError`.
 *
 * Subclass hierarchy:
 *   AppError
 *   ├── DomainException       — business rule violations (domain layer)
 *   ├── ApplicationException  — use-case level failures (application layer)
 *   └── InfrastructureException — database, network, provider errors
 */
export abstract class AppError extends Error {
  /** Machine-readable error code for clients and logs. e.g. "INSUFFICIENT_FUNDS" */
  abstract readonly code: string;

  /** HTTP status code hint for the global error filter. */
  abstract readonly httpStatus: number;

  constructor(message: string, cause?: Error) {
    super(message);
    this.name = this.constructor.name;

    // Preserve the original stack when wrapping a cause.
    if (cause) {
      this.stack = `${this.stack}\nCaused by: ${cause.stack}`;
    }

    // Maintains correct prototype chain in transpiled ES5 targets.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
