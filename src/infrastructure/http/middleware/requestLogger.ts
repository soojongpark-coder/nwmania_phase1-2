import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../logging/Logger';
import { RequestContext } from '../../context/RequestContext';

/**
 * Extend Express Request with per-request typed fields.
 *
 * `req.log`           — child logger with correlationId pre-bound; use this
 *                       everywhere instead of the root `logger` singleton.
 * `req.correlationId` — client-supplied or generated trace ID; echoed in response.
 * `req.requestId`     — fresh UUID per request; internal tracing only.
 */
declare global {
  namespace Express {
    interface Request {
      log: ReturnType<typeof logger.child>;
      correlationId: string;
      requestId: string;
    }
  }
}

/**
 * Request context and logging middleware.
 *
 * Must be the FIRST middleware registered (before routes and auth) so that
 * all subsequent middleware and handlers run inside the AsyncLocalStorage
 * context and have access to RequestContext.getCorrelationId() etc.
 *
 * ─── What this middleware does ────────────────────────────────────────────────
 *
 *   1. Generates a unique `requestId` (always fresh, internal use).
 *   2. Reads `X-Correlation-ID` header or generates a `correlationId`
 *      (may be client-supplied for cross-service trace linking).
 *   3. Seeds the AsyncLocalStorage RequestContext store so the entire
 *      call stack — including domain services — can access these IDs.
 *   4. Attaches `req.log`, a child logger with request metadata pre-bound,
 *      so all request-scoped logs automatically include the correlationId.
 *   5. Echoes `X-Correlation-ID` and `X-Request-ID` in the response headers.
 *   6. Logs the incoming request and the final response with timing.
 *
 * ─── PII safety ───────────────────────────────────────────────────────────────
 *
 *   This middleware deliberately does NOT log:
 *     - Request or response bodies
 *     - Authorization headers
 *     - Cookie values
 *     - Query string parameters (may contain tokens)
 *
 *   Log those only at DEBUG level from within the specific handler that
 *   needs them, after redacting sensitive fields.
 *
 * @example
 * // In app.ts — register before all routes:
 * app.use(requestContext);
 *
 * // In a controller — use req.log instead of the root logger:
 * async create(req: Request, res: Response): Promise<void> {
 *   req.log.info('Creating trade', { sellerId: req.body.sellerId });
 *   // ...
 * }
 *
 * // In an application service — access context without req reference:
 * const correlationId = RequestContext.getCorrelationId();
 * this.addDomainEvent(new TradeCompleted({ tradeId, correlationId }));
 */
export function requestContext(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const requestId = uuidv4();
  const correlationId =
    (req.headers['x-correlation-id'] as string | undefined)?.trim() ||
    uuidv4();

  // ─── Seed the AsyncLocalStorage context ─────────────────────────────────
  // All code called within next() — including async continuations — will
  // inherit this store via Node's AsyncLocalStorage propagation rules.
  RequestContext.run(
    {
      requestId,
      correlationId,
      method: req.method,
      path: req.path,
      startedAt: process.hrtime.bigint(),
    },
    () => {
      // ─── Attach typed fields to req ──────────────────────────────────────
      req.requestId = requestId;
      req.correlationId = correlationId;

      // Child logger inherits all parent transports and config but adds
      // these fields to every log line emitted via req.log.
      req.log = logger.child({
        requestId,
        correlationId,
        method: req.method,
        path: req.path,
      });

      // ─── Response headers ────────────────────────────────────────────────
      // X-Request-ID  — internal, not shown to users in UIs
      // X-Correlation-ID — echoed back so clients can reference it in tickets
      res.setHeader('X-Request-ID', requestId);
      res.setHeader('X-Correlation-ID', correlationId);

      // ─── Incoming request log ────────────────────────────────────────────
      req.log.info('Request received', {
        userAgent: req.headers['user-agent'],
        // Content-Type is safe to log; Authorization header is NOT.
        contentType: req.headers['content-type'],
      });

      // ─── Outgoing response log ───────────────────────────────────────────
      res.on('finish', () => {
        const store = RequestContext.get();
        const durationMs = store
          ? Number(process.hrtime.bigint() - store.startedAt) / 1_000_000
          : -1;

        // Log level reflects the response outcome:
        //   5xx → error (unexpected server failure)
        //   4xx → warn  (client error, expected)
        //   2xx/3xx → info (nominal)
        const level =
          res.statusCode >= 500
            ? 'error'
            : res.statusCode >= 400
              ? 'warn'
              : 'info';

        req.log[level]('Request completed', {
          statusCode: res.statusCode,
          durationMs: Math.round(durationMs),
        });
      });

      next();
    },
  );
}
