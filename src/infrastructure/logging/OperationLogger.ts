import { ILogger } from './Logger';

// ─── Trace context ────────────────────────────────────────────────────────────

/**
 * PilotLogContext — the canonical set of trace fields for a single application
 * operation during the pilot migration phase.
 *
 * Every field that is available is written into the child logger's bindings so
 * it appears automatically in every log entry produced during that operation —
 * even when multiple intermediate steps produce log output.
 *
 * ─── Field semantics ──────────────────────────────────────────────────────────
 *
 *   operationName    — Short dot-notation name for the operation.
 *                      Written to the `operation` field in log output.
 *                      Examples: 'trade.initiate', 'payment.process',
 *                               'trade.cancel', 'trade.complete'
 *
 *   correlationId    — The request-scoped correlation ID, propagated from the
 *                      X-Correlation-ID HTTP header via AsyncLocalStorage.
 *                      Present from the very first log call in every operation.
 *
 *   tradeId          — Available once the Trade aggregate has been loaded or
 *                      created. Injected via `withTradeId()`.
 *
 *   paymentRequestId — Available once the PaymentRequest aggregate is known.
 *                      Injected via `withPaymentId()`.
 *
 *   riskDecisionId   — Available after IRiskCheckService.check() returns.
 *                      Injected via `withRiskDecisionId()`.
 *                      Links every subsequent log entry to the exact decision
 *                      record in the risk log repository.
 */
export interface PilotLogContext {
  readonly operationName:     string;
  readonly correlationId:     string;
  readonly tradeId?:          string;
  readonly paymentRequestId?: string;
  readonly riskDecisionId?:   string;

  // ─── Phase 3 domain trace fields ──────────────────────────────────────

  /** Listing aggregate ID — set when a listing is loaded or created. */
  readonly listingId?:         string;

  /** AccountListing aggregate ID — set during account listing operations. */
  readonly accountListingId?:  string;

  /** Wallet aggregate ID — set during wallet operations. */
  readonly walletId?:          string;

  /** Wallet reservation ID — set during reservation create/settle/release. */
  readonly reservationId?:     string;

  /** Dispute aggregate ID — set during dispute operations. */
  readonly disputeId?:         string;

  /** Risk log entry ID — set after RiskEvaluationOrchestrator evaluates. */
  readonly riskLogId?:         string;
}

// ─── OperationLogger ─────────────────────────────────────────────────────────

/**
 * OperationLogger — structured, trace-field-aware logger for the pilot phase.
 *
 * ─── Purpose ──────────────────────────────────────────────────────────────────
 *
 *   During the migration pilot, every operation must carry four trace fields
 *   (correlationId, tradeId, paymentRequestId, riskDecisionId) in its log
 *   entries. Without a central abstraction those fields must be repeated at
 *   every call site, leading to copy-paste errors and inconsistent output.
 *
 *   `OperationLogger` wraps an `ILogger` and pre-binds all available trace
 *   fields via Pino's `child()` mechanism. Every log method delegates to the
 *   child logger, so the trace fields appear automatically at the top level of
 *   the JSON log object alongside the message.
 *
 * ─── Immutable enrichment ─────────────────────────────────────────────────────
 *
 *   Instances are immutable. `withTradeId()`, `withPaymentId()`, and
 *   `withRiskDecisionId()` each return a NEW `OperationLogger` whose internal
 *   child logger carries the additional field. The original instance is
 *   unchanged.
 *
 *   This allows an operation to progressively narrow its trace context as IDs
 *   become known:
 *
 *   @example
 *   let log = OperationLogger.create(this._logger, 'trade.initiate', correlationId);
 *   log.start();
 *
 *   // … risk check runs …
 *   log = log.withRiskDecisionId(riskDecision.decisionId);
 *
 *   // … trade aggregate created and saved …
 *   log = log.withTradeId(trade.id.value);
 *
 *   // … payment aggregate created …
 *   log = log.withPaymentId(paymentId);
 *   log.success('trade.initiate: completed', { riskDecisionType: riskDecision.type });
 *   // ↑ log entry includes correlationId, riskDecisionId, tradeId, paymentRequestId
 *
 * ─── Log level convention ─────────────────────────────────────────────────────
 *
 *   start()   → DEBUG  Entry point of the operation.
 *   step()    → DEBUG  Named checkpoint. Use for intermediate milestones.
 *   success() → INFO   Operation completed successfully.
 *   warn()    → WARN   Expected failure (not found, guard rejected, etc.).
 *   error()   → ERROR  Unexpected failure or reconciliation alert.
 *
 * ─── No shared mutable state ──────────────────────────────────────────────────
 *
 *   The class stores only the Pino child logger and the context DTO.
 *   Both are set in the constructor and never mutated. The `with*` methods
 *   produce new instances rather than mutating `_ctx`.
 */
export class OperationLogger {
  private constructor(
    /** Pre-bound child logger — carries all current trace fields. */
    private readonly _log: ILogger,
    private readonly _ctx: PilotLogContext,
  ) {}

  // ─── Factory ────────────────────────────────────────────────────────────────

  /**
   * Create an `OperationLogger` bound to the given operation name and
   * correlation ID.
   *
   * Internally calls `logger.child({ operation, correlationId })` so that every
   * subsequent log call through the returned instance automatically includes
   * both fields without repetition.
   *
   * @param logger        — The base `ILogger` to wrap (e.g. injected via DI).
   * @param operationName — Short dot-notation operation identifier.
   * @param correlationId — The request-scoped correlation ID from AsyncLocalStorage.
   */
  static create(
    logger:        ILogger,
    operationName: string,
    correlationId: string,
  ): OperationLogger {
    const ctx: PilotLogContext = { operationName, correlationId };
    const child = logger.child({ operation: operationName, correlationId });
    return new OperationLogger(child, ctx);
  }

  // ─── Immutable enrichment ───────────────────────────────────────────────────

  /**
   * Return a new `OperationLogger` with `tradeId` added to the trace context.
   *
   * The `tradeId` field will appear in every log entry produced by the
   * returned instance. The current instance is unchanged.
   */
  withTradeId(tradeId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ tradeId }),
      { ...this._ctx, tradeId },
    );
  }

  /**
   * Return a new `OperationLogger` with `paymentRequestId` added to the trace
   * context.
   */
  withPaymentId(paymentRequestId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ paymentRequestId }),
      { ...this._ctx, paymentRequestId },
    );
  }

  /**
   * Return a new `OperationLogger` with `riskDecisionId` added to the trace
   * context.
   *
   * Call this immediately after `IRiskCheckService.check()` returns so that
   * all subsequent log entries — success, failure, step — reference the exact
   * risk decision record in the log repository.
   */
  withRiskDecisionId(riskDecisionId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ riskDecisionId }),
      { ...this._ctx, riskDecisionId },
    );
  }

  // ─── Phase 3 enrichment ─────────────────────────────────────────────────────

  /** Add listingId to the trace context. */
  withListingId(listingId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ listingId }),
      { ...this._ctx, listingId },
    );
  }

  /** Add accountListingId to the trace context. */
  withAccountListingId(accountListingId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ accountListingId }),
      { ...this._ctx, accountListingId },
    );
  }

  /** Add walletId to the trace context. */
  withWalletId(walletId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ walletId }),
      { ...this._ctx, walletId },
    );
  }

  /** Add reservationId to the trace context. */
  withReservationId(reservationId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ reservationId }),
      { ...this._ctx, reservationId },
    );
  }

  /** Add disputeId to the trace context. */
  withDisputeId(disputeId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ disputeId }),
      { ...this._ctx, disputeId },
    );
  }

  /** Add riskLogId (from RiskEvaluationOrchestrator) to the trace context. */
  withRiskLogId(riskLogId: string): OperationLogger {
    return new OperationLogger(
      this._log.child({ riskLogId }),
      { ...this._ctx, riskLogId },
    );
  }

  // ─── Logging methods ────────────────────────────────────────────────────────

  /**
   * Log at **DEBUG** level that the operation has started.
   *
   * Message: `"<operationName>: started"`
   *
   * @param extra — Optional additional fields to include in this entry only.
   */
  start(extra?: Record<string, unknown>): void {
    this._log.debug(`${this._ctx.operationName}: started`, extra);
  }

  /**
   * Log at **DEBUG** level a named checkpoint within the operation.
   *
   * Message: `"<operationName>: <name>"`
   * An additional `step` field is added: `{ step: name, ...extra }`.
   *
   * @param name  — Short identifier for this checkpoint (e.g. 'trade-created').
   * @param extra — Optional additional context for this specific step.
   */
  step(name: string, extra?: Record<string, unknown>): void {
    this._log.debug(`${this._ctx.operationName}: ${name}`, { step: name, ...extra });
  }

  /**
   * Log at **INFO** level a successful operation outcome or milestone.
   *
   * @param msg   — Descriptive message (e.g. 'trade.initiate: completed').
   * @param extra — Optional additional context.
   */
  success(msg: string, extra?: Record<string, unknown>): void {
    this._log.info(msg, extra);
  }

  /**
   * Log at **WARN** level an expected failure or degraded-path outcome.
   *
   * Use for: entity not found, guard rejection, duplicate conflict,
   * non-critical best-effort failure (e.g. refund skipped).
   *
   * @param msg   — Descriptive message.
   * @param extra — Optional additional context.
   */
  warn(msg: string, extra?: Record<string, unknown>): void {
    this._log.warn(msg, extra);
  }

  /**
   * Log at **ERROR** level an unexpected failure or reconciliation alert.
   *
   * Use for: infrastructure errors that leave the system in an inconsistent
   * state (e.g. wallet settled but trade persist failed), unhandled exceptions,
   * event bus dispatch failures.
   *
   * @param msg   — Descriptive message.
   * @param extra — Optional additional context (include reconciliation payload).
   */
  error(msg: string, extra?: Record<string, unknown>): void {
    this._log.error(msg, extra);
  }

  // ─── Context inspection ─────────────────────────────────────────────────────

  /**
   * The current trace context. Useful for test assertions and introspection.
   */
  get context(): Readonly<PilotLogContext> {
    return this._ctx;
  }
}
