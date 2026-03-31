import pino, { Logger as PinoLogger } from 'pino';
import { appConfig } from '../config/AppConfig';

/**
 * Application logger interface.
 *
 * Keeping a thin interface here means application-layer code can depend
 * on ILogger rather than pino directly, making it testable without
 * injecting a real logger.
 */
export interface ILogger {
  trace(msg: string, context?: Record<string, unknown>): void;
  debug(msg: string, context?: Record<string, unknown>): void;
  info(msg: string, context?: Record<string, unknown>): void;
  warn(msg: string, context?: Record<string, unknown>): void;
  error(msg: string, context?: Record<string, unknown>): void;
  fatal(msg: string, context?: Record<string, unknown>): void;
  /** Create a child logger with additional default context fields. */
  child(bindings: Record<string, unknown>): ILogger;
}

// ─── Pino-backed implementation ───────────────────────────────────────────────

class PinoLoggerAdapter implements ILogger {
  constructor(private readonly _pino: PinoLogger) {}

  trace(msg: string, context?: Record<string, unknown>): void {
    this._pino.trace(context ?? {}, msg);
  }
  debug(msg: string, context?: Record<string, unknown>): void {
    this._pino.debug(context ?? {}, msg);
  }
  info(msg: string, context?: Record<string, unknown>): void {
    this._pino.info(context ?? {}, msg);
  }
  warn(msg: string, context?: Record<string, unknown>): void {
    this._pino.warn(context ?? {}, msg);
  }
  error(msg: string, context?: Record<string, unknown>): void {
    this._pino.error(context ?? {}, msg);
  }
  fatal(msg: string, context?: Record<string, unknown>): void {
    this._pino.fatal(context ?? {}, msg);
  }
  child(bindings: Record<string, unknown>): ILogger {
    return new PinoLoggerAdapter(this._pino.child(bindings));
  }
}

function createRootLogger(): ILogger {
  const transport =
    appConfig.logging.pretty
      ? {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:standard',
            ignore: 'pid,hostname',
          },
        }
      : undefined;

  const pinoInstance = pino({
    level: appConfig.logging.level,
    base: {
      app: appConfig.app.name,
      version: appConfig.app.version,
      env: appConfig.app.env,
    },
    // ISO timestamps in production; epoch ms is cheaper but less readable
    timestamp: pino.stdTimeFunctions.isoTime,
    transport,
  });

  return new PinoLoggerAdapter(pinoInstance);
}

/** Root application logger — singleton. */
export const logger: ILogger = createRootLogger();
