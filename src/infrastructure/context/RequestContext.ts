import { AsyncLocalStorage } from 'async_hooks';

/**
 * Per-request context store.
 *
 * Holds data that is scoped to a single incoming HTTP request (or async
 * background job) and needs to be accessible deep in the call stack without
 * being threaded through every function signature.
 *
 * ─── requestId vs correlationId ──────────────────────────────────────────────
 *
 *   requestId     — unique per HTTP request, generated fresh every time.
 *                   Used to correlate all log lines from a single request.
 *                   Never shared with the client.
 *
 *   correlationId — may be provided by the client (X-Correlation-ID header)
 *                   or generated if absent. Passed back in the response header
 *                   so the client can use it in support tickets.
 *                   Also forwarded in outbound event payloads so downstream
 *                   services can link their logs to the original request.
 */
export interface RequestContextStore {
  /** Fresh UUID for every HTTP request — internal tracing only. */
  readonly requestId: string;

  /**
   * Client-supplied or generated correlation ID.
   * Propagated in events and outbound calls for cross-service trace linking.
   */
  readonly correlationId: string;

  /** HTTP method of the originating request. e.g. 'POST' */
  readonly method: string;

  /** Path of the originating request. e.g. '/api/v1/trades' */
  readonly path: string;

  /** Wall-clock timestamp when the request was received (high-resolution). */
  readonly startedAt: bigint;

  /**
   * Authenticated user ID, set by the auth middleware after JWT verification.
   * Undefined until the auth layer populates it.
   */
  userId?: string;
}

// ─── AsyncLocalStorage instance ───────────────────────────────────────────────

/**
 * The underlying Node.js AsyncLocalStorage instance.
 *
 * AsyncLocalStorage propagates the store automatically across:
 *   - async/await chains
 *   - Promises
 *   - setTimeout / setImmediate callbacks
 *   - EventEmitter handlers
 *
 * This means any code that runs synchronously or asynchronously within the
 * same request context (initiated by the requestContext middleware) can call
 * RequestContext.get() without receiving or passing the context explicitly.
 */
const _storage = new AsyncLocalStorage<RequestContextStore>();

// ─── Public API ───────────────────────────────────────────────────────────────

export const RequestContext = {
  /**
   * Run `fn` inside the given context store.
   * Called by the `requestContext` middleware at the start of each request.
   *
   * All async work triggered by `fn` will automatically inherit this store.
   *
   * @example
   * // In middleware:
   * RequestContext.run(store, () => next());
   */
  run<T>(store: RequestContextStore, fn: () => T): T {
    return _storage.run(store, fn);
  },

  /**
   * Returns the current store, or undefined if called outside a request context.
   *
   * @example
   * const ctx = RequestContext.get();
   * if (ctx) logger.info('processing', { correlationId: ctx.correlationId });
   */
  get(): RequestContextStore | undefined {
    return _storage.getStore();
  },

  /**
   * Returns the correlationId of the current request.
   * Falls back to 'no-context' when called outside a request (e.g. background jobs,
   * startup code). Callers should never need to handle undefined.
   *
   * @example
   * // In a domain event factory:
   * const correlationId = RequestContext.getCorrelationId();
   * this.addDomainEvent(new TradeCompleted({ tradeId, correlationId }));
   */
  getCorrelationId(): string {
    return _storage.getStore()?.correlationId ?? 'no-context';
  },

  /**
   * Returns the internal requestId of the current request.
   * Falls back to 'no-context' when called outside a request.
   */
  getRequestId(): string {
    return _storage.getStore()?.requestId ?? 'no-context';
  },

  /**
   * Returns the authenticated user ID from the current context.
   * Undefined until the auth middleware populates it.
   *
   * @example
   * const userId = RequestContext.getUserId();
   * if (!userId) throw new UnauthorizedException();
   */
  getUserId(): string | undefined {
    return _storage.getStore()?.userId;
  },

  /**
   * Attaches the authenticated user ID to the current context store.
   * Called by the auth middleware after JWT verification.
   *
   * Safe to call multiple times — subsequent calls overwrite the previous value.
   *
   * @example
   * // In an auth middleware:
   * const payload = verifyJwt(token);
   * RequestContext.setUserId(payload.sub);
   */
  setUserId(userId: string): void {
    const store = _storage.getStore();
    if (store) {
      // AsyncLocalStorage stores are plain objects — mutation is intentional here.
      (store as RequestContextStore & { userId: string }).userId = userId;
    }
  },
} as const;
