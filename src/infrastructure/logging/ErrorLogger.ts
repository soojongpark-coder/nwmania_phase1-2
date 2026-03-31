import { AppError } from '../../shared/domain/exceptions/AppError';
import { DomainException } from '../../shared/domain/exceptions/DomainException';
import { ApplicationException } from '../../shared/domain/exceptions/ApplicationException';
import { InfrastructureException, EventBusException } from '../../shared/domain/exceptions/InfrastructureException';
import { ILogger, logger as rootLogger } from './Logger';
import { RequestContext } from '../context/RequestContext';

/**
 * Describes how a specific error class should be logged.
 */
interface ErrorLogStrategy {
  /** Pino log level to use. */
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  /** Whether to include the full stack trace in the log entry. */
  includeStack: boolean;
  /** Short category label added to every log entry for log aggregation filtering. */
  category: 'domain' | 'application' | 'infrastructure' | 'unknown';
}

/**
 * Structured representation of a logged error — what ends up in the log sink.
 */
export interface ErrorLogEntry {
  /** Stable machine-readable error code. e.g. 'NOT_FOUND', 'CONCURRENCY_CONFLICT' */
  errorCode: string;
  /** Error category for log aggregation (domain / application / infrastructure). */
  category: ErrorLogStrategy['category'];
  /** HTTP status that will be returned to the client. */
  httpStatus: number;
  /** Human-readable message (safe to log). */
  message: string;
  /** Error class name. e.g. 'NotFoundException', 'DatabaseException' */
  errorType: string;
  /** correlationId from RequestContext — links this log line to the originating request. */
  correlationId: string;
  /** requestId from RequestContext — internal per-request trace ID. */
  requestId: string;
  /** Stack trace — only included for infrastructure and unknown errors. */
  stack?: string;
  /** Original cause chain, if present. */
  cause?: string;
}

/**
 * Centralised error logging service.
 *
 * Encapsulates the entire error logging strategy so that the error handler
 * middleware stays thin and the logging rules are testable and extensible
 * in one place.
 *
 * ─── Logging strategy ────────────────────────────────────────────────────────
 *
 *   DomainException       → WARN  | no stack | category: domain
 *     - These are expected business rule violations. They provide no signal
 *       about system health. Logging them at WARN keeps alert noise low.
 *
 *   ApplicationException  → WARN  | no stack | category: application
 *     - Expected failure paths (not found, validation, auth). Normal traffic.
 *
 *   InfrastructureException → ERROR | with stack | category: infrastructure
 *     - Unexpected external failures. Actionable — should trigger alerts.
 *
 *   EventBusException     → FATAL | with stack | category: infrastructure
 *     - Event bus failures break domain consistency. Requires immediate action.
 *
 *   Unknown errors        → ERROR | with stack | category: unknown
 *     - Anything that escaped our error hierarchy is a bug. Always log fully.
 *
 * ─── Usage ────────────────────────────────────────────────────────────────────
 *
 * @example
 * // In the global error handler:
 * errorLogger.log(err, req.log);
 *
 * // Standalone (outside HTTP context, e.g. background jobs):
 * errorLogger.log(err);
 *
 * // Access the structured entry for custom processing:
 * const entry = errorLogger.buildEntry(err);
 * metricsClient.increment('errors', { code: entry.errorCode });
 */
export class ErrorLogger {
  constructor(private readonly _logger: ILogger = rootLogger) {}

  /**
   * Classify an error and return its logging strategy.
   * Exported for testing and for metrics integrations.
   */
  classify(err: unknown): ErrorLogStrategy {
    if (err instanceof EventBusException) {
      // Event bus failures are critical — they break domain consistency.
      return { level: 'fatal', includeStack: true, category: 'infrastructure' };
    }
    if (err instanceof InfrastructureException) {
      return { level: 'error', includeStack: true, category: 'infrastructure' };
    }
    if (err instanceof DomainException) {
      return { level: 'warn', includeStack: false, category: 'domain' };
    }
    if (err instanceof ApplicationException) {
      return { level: 'warn', includeStack: false, category: 'application' };
    }
    // Catch-all: unknown errors are always bugs.
    return { level: 'error', includeStack: true, category: 'unknown' };
  }

  /**
   * Build a structured log entry from any error value.
   * The entry is safe to pass to any ILogger method.
   */
  buildEntry(err: unknown): ErrorLogEntry {
    const strategy = this.classify(err);
    const correlationId = RequestContext.getCorrelationId();
    const requestId = RequestContext.getRequestId();

    if (err instanceof AppError) {
      return {
        errorCode: err.code,
        category: strategy.category,
        httpStatus: err.httpStatus,
        message: err.message,
        errorType: err.constructor.name,
        correlationId,
        requestId,
        ...(strategy.includeStack && err.stack ? { stack: err.stack } : {}),
      };
    }

    // Unknown / non-AppError
    const isError = err instanceof Error;
    return {
      errorCode: 'UNKNOWN_ERROR',
      category: 'unknown',
      httpStatus: 500,
      message: isError ? err.message : String(err),
      errorType: isError ? err.constructor.name : 'UnknownError',
      correlationId,
      requestId,
      ...(isError && err.stack ? { stack: err.stack } : {}),
    };
  }

  /**
   * Log the error using the appropriate level and context.
   *
   * @param err          - Any thrown value (Error, AppError, or unknown).
   * @param contextLogger - Optional per-request child logger. Falls back to root logger.
   */
  log(err: unknown, contextLogger?: ILogger): void {
    const log = contextLogger ?? this._logger;
    const strategy = this.classify(err);
    const entry = this.buildEntry(err);

    // Build the human-readable message prefix for the log line.
    const message =
      strategy.category === 'unknown'
        ? `Unhandled exception: ${entry.message}`
        : `${strategy.category.charAt(0).toUpperCase() + strategy.category.slice(1)} error [${entry.errorCode}]: ${entry.message}`;

    log[strategy.level](message, entry as unknown as Record<string, unknown>);
  }
}

/** Singleton instance — use this unless you need a custom logger binding. */
export const errorLogger = new ErrorLogger();
