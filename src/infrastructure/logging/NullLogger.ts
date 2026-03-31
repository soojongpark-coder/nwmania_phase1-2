import { ILogger } from './Logger';

/**
 * NULL_LOGGER — a no-op `ILogger` that discards every call.
 *
 * Use as the default value for optional `ILogger` constructor parameters so
 * that classes work correctly without a logger injected (tests, local dev,
 * legacy wiring paths that have not yet been updated).
 *
 * Importing this file does NOT trigger Pino initialisation — it only imports
 * the `ILogger` type from Logger.ts, not the root logger singleton.
 *
 * @example
 * // Optional logger with safe default:
 * constructor(
 *   private readonly _repo:   ITradeRepository,
 *   private readonly _logger: ILogger = NULL_LOGGER,
 * ) {}
 */
export const NULL_LOGGER: ILogger = {
  trace:  () => {},
  debug:  () => {},
  info:   () => {},
  warn:   () => {},
  error:  () => {},
  fatal:  () => {},
  child:  function () { return this; },
};
