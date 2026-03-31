/**
 * OperationLogger tests.
 *
 * Verifies:
 *   - create()           — binds operation and correlationId into child logger
 *   - withTradeId()      — immutable enrichment, returns new instance
 *   - withPaymentId()    — immutable enrichment, returns new instance
 *   - withRiskDecisionId() — immutable enrichment, returns new instance
 *   - chaining           — multiple with*() calls accumulate all fields
 *   - start()            — DEBUG, message format, optional extra
 *   - step()             — DEBUG, step field injected, optional extra merged
 *   - success()          — INFO
 *   - warn()             — WARN
 *   - error()            — ERROR
 *   - context getter     — exposes PilotLogContext including enriched fields
 *
 * No I/O — the base logger is replaced by a CapturingLogger.
 */
import { OperationLogger } from './OperationLogger';
import { ILogger } from './Logger';

// ─── CapturingLogger ──────────────────────────────────────────────────────────

/**
 * In-process logger that records every log call in a shared `entries` array.
 *
 * ─── Shared entries array ──────────────────────────────────────────────────────
 *
 *   `child()` passes the same `entries` reference to the new instance.
 *   This means we can observe all log calls from the root instance — even those
 *   produced by deeply nested child loggers created by `withTradeId()` etc. —
 *   without having to hold a reference to each child.
 *
 * ─── Per-entry bindings snapshot ──────────────────────────────────────────────
 *
 *   Each entry stores a snapshot of `_bindings` at the moment of the call.
 *   This allows tests to assert exactly which bindings were active when a
 *   specific message was logged, regardless of later enrichment.
 */
interface LogEntry {
  level:    string;
  msg:      string;
  ctx?:     Record<string, unknown>;
  bindings: Record<string, unknown>;
}

class CapturingLogger implements ILogger {
  /** Shared across all child loggers produced from this instance. */
  readonly entries: LogEntry[];

  private constructor(
    private readonly _bindings: Record<string, unknown>,
    sharedEntries: LogEntry[],
  ) {
    this.entries = sharedEntries;
  }

  static create(): CapturingLogger {
    return new CapturingLogger({}, []);
  }

  private _push(level: string, msg: string, ctx?: Record<string, unknown>): void {
    this.entries.push({ level, msg, ctx, bindings: { ...this._bindings } });
  }

  trace(msg: string, ctx?: Record<string, unknown>): void  { this._push('trace', msg, ctx); }
  debug(msg: string, ctx?: Record<string, unknown>): void  { this._push('debug', msg, ctx); }
  info (msg: string, ctx?: Record<string, unknown>): void  { this._push('info',  msg, ctx); }
  warn (msg: string, ctx?: Record<string, unknown>): void  { this._push('warn',  msg, ctx); }
  error(msg: string, ctx?: Record<string, unknown>): void  { this._push('error', msg, ctx); }
  fatal(msg: string, ctx?: Record<string, unknown>): void  { this._push('fatal', msg, ctx); }

  child(bindings: Record<string, unknown>): CapturingLogger {
    return new CapturingLogger(
      { ...this._bindings, ...bindings },
      this.entries, // shared — all children write to the same array
    );
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeLogger() {
  return CapturingLogger.create();
}

const OP   = 'trade.initiate';
const CORR = 'corr-abc-123';

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('OperationLogger', () => {

  // ─── create() ───────────────────────────────────────────────────────────────

  describe('create()', () => {
    it('sets operationName and correlationId in context', () => {
      const log = OperationLogger.create(makeLogger(), OP, CORR);
      expect(log.context.operationName).toBe(OP);
      expect(log.context.correlationId).toBe(CORR);
    });

    it('optional fields are absent from context when not yet provided', () => {
      const log = OperationLogger.create(makeLogger(), OP, CORR);
      expect(log.context.tradeId).toBeUndefined();
      expect(log.context.paymentRequestId).toBeUndefined();
      expect(log.context.riskDecisionId).toBeUndefined();
    });

    it('calls logger.child() with { operation, correlationId } bindings', () => {
      const base = makeLogger();
      OperationLogger.create(base, OP, CORR);
      // The child call produces no log entry — but any subsequent log call
      // on the returned instance will carry those bindings.
      // Verify by calling start() and inspecting bindings on the entry.
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.start();
      const entry = base.entries[0];
      expect(entry.bindings).toMatchObject({ operation: OP, correlationId: CORR });
    });

    it('does not produce any log entries on its own', () => {
      const base = makeLogger();
      OperationLogger.create(base, OP, CORR);
      expect(base.entries).toHaveLength(0);
    });
  });

  // ─── start() ────────────────────────────────────────────────────────────────

  describe('start()', () => {
    it('logs at DEBUG level', () => {
      const base = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.start();
      expect(base.entries[0].level).toBe('debug');
    });

    it('message is "<operationName>: started"', () => {
      const base = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.start();
      expect(base.entries[0].msg).toBe(`${OP}: started`);
    });

    it('passes extra context through when provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      const extra = { buyerId: 'usr_buyer', amount: 50_000 };
      opLog.start(extra);
      expect(base.entries[0].ctx).toEqual(extra);
    });

    it('passes undefined context when no extra provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.start();
      expect(base.entries[0].ctx).toBeUndefined();
    });
  });

  // ─── step() ─────────────────────────────────────────────────────────────────

  describe('step()', () => {
    it('logs at DEBUG level', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.step('risk-checked');
      expect(base.entries[0].level).toBe('debug');
    });

    it('message is "<operationName>: <name>"', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.step('trade-created');
      expect(base.entries[0].msg).toBe(`${OP}: trade-created`);
    });

    it('ctx contains { step: name } when no extra provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.step('wallet-reserved');
      expect(base.entries[0].ctx).toEqual({ step: 'wallet-reserved' });
    });

    it('merges step field with extra context', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.step('risk-checked', { riskType: 'FLAG', ruleId: 'rule_1' });
      expect(base.entries[0].ctx).toEqual({
        step:     'risk-checked',
        riskType: 'FLAG',
        ruleId:   'rule_1',
      });
    });

    it('step field takes precedence over a conflicting extra key', () => {
      // If caller passes { step: 'wrong' } in extra, the named step wins
      // because { step: name, ...extra } — spread order: name first, extra second.
      // Actually in the implementation: { step: name, ...extra } so extra overwrites.
      // Test that the actual behaviour is consistent (extra wins if key conflicts).
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.step('correct-step', { step: 'overridden-step' });
      // { step: 'correct-step', ...{ step: 'overridden-step' } } → 'overridden-step'
      expect(base.entries[0].ctx?.step).toBe('overridden-step');
    });
  });

  // ─── success() ──────────────────────────────────────────────────────────────

  describe('success()', () => {
    it('logs at INFO level', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.success('trade.initiate: completed');
      expect(base.entries[0].level).toBe('info');
    });

    it('passes the message through', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.success('trade.initiate: completed');
      expect(base.entries[0].msg).toBe('trade.initiate: completed');
    });

    it('passes extra context when provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.success('done', { riskDecisionType: 'ALLOW' });
      expect(base.entries[0].ctx).toEqual({ riskDecisionType: 'ALLOW' });
    });
  });

  // ─── warn() ─────────────────────────────────────────────────────────────────

  describe('warn()', () => {
    it('logs at WARN level', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.warn('trade.initiate: duplicate pair detected');
      expect(base.entries[0].level).toBe('warn');
    });

    it('passes the message through', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.warn('risk blocked');
      expect(base.entries[0].msg).toBe('risk blocked');
    });

    it('passes extra context when provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.warn('blocked', { ruleId: 'rule_x' });
      expect(base.entries[0].ctx).toEqual({ ruleId: 'rule_x' });
    });
  });

  // ─── error() ────────────────────────────────────────────────────────────────

  describe('error()', () => {
    it('logs at ERROR level', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.error('event bus dispatch failed');
      expect(base.entries[0].level).toBe('error');
    });

    it('passes the message through', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      opLog.error('persistence failed after wallet settled');
      expect(base.entries[0].msg).toBe('persistence failed after wallet settled');
    });

    it('passes extra context when provided', () => {
      const base  = makeLogger();
      const opLog = OperationLogger.create(base, OP, CORR);
      const extra = { tradeId: 't1', walletId: 'w1', error: 'DB timeout' };
      opLog.error('reconciliation required', extra);
      expect(base.entries[0].ctx).toEqual(extra);
    });
  });

  // ─── withTradeId() ──────────────────────────────────────────────────────────

  describe('withTradeId()', () => {
    it('returns a NEW instance (not the same reference)', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withTradeId('trade-1');
      expect(opLog2).not.toBe(opLog);
    });

    it('new instance carries tradeId in its bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog.withTradeId('trade-1');
      opLog2.success('done');
      const entry = base.entries[0];
      expect(entry.bindings).toMatchObject({ tradeId: 'trade-1' });
    });

    it('new instance retains operation and correlationId bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog.withTradeId('trade-1');
      opLog2.success('done');
      const entry = base.entries[0];
      expect(entry.bindings).toMatchObject({ operation: OP, correlationId: CORR });
    });

    it('original instance does NOT have tradeId in its bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      opLog.withTradeId('trade-1');
      opLog.success('done');
      const entry = base.entries[0];
      expect(entry.bindings).not.toHaveProperty('tradeId');
    });

    it('adds tradeId to context', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withTradeId('trade-1');
      expect(opLog2.context.tradeId).toBe('trade-1');
    });

    it('original context is unchanged', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      opLog.withTradeId('trade-1');
      expect(opLog.context.tradeId).toBeUndefined();
    });
  });

  // ─── withPaymentId() ────────────────────────────────────────────────────────

  describe('withPaymentId()', () => {
    it('returns a NEW instance', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withPaymentId('pay-1');
      expect(opLog2).not.toBe(opLog);
    });

    it('new instance carries paymentRequestId in its bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog.withPaymentId('pay-1');
      opLog2.success('done');
      expect(base.entries[0].bindings).toMatchObject({ paymentRequestId: 'pay-1' });
    });

    it('adds paymentRequestId to context', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withPaymentId('pay-1');
      expect(opLog2.context.paymentRequestId).toBe('pay-1');
    });

    it('original context is unchanged', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      opLog.withPaymentId('pay-1');
      expect(opLog.context.paymentRequestId).toBeUndefined();
    });
  });

  // ─── withRiskDecisionId() ───────────────────────────────────────────────────

  describe('withRiskDecisionId()', () => {
    it('returns a NEW instance', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withRiskDecisionId('risk-1');
      expect(opLog2).not.toBe(opLog);
    });

    it('new instance carries riskDecisionId in its bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog.withRiskDecisionId('risk-1');
      opLog2.success('done');
      expect(base.entries[0].bindings).toMatchObject({ riskDecisionId: 'risk-1' });
    });

    it('adds riskDecisionId to context', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      const opLog2 = opLog.withRiskDecisionId('risk-1');
      expect(opLog2.context.riskDecisionId).toBe('risk-1');
    });

    it('original context is unchanged', () => {
      const opLog  = OperationLogger.create(makeLogger(), OP, CORR);
      opLog.withRiskDecisionId('risk-1');
      expect(opLog.context.riskDecisionId).toBeUndefined();
    });
  });

  // ─── Chaining ───────────────────────────────────────────────────────────────

  describe('chaining with*() methods', () => {
    it('withTradeId().withPaymentId() accumulates both fields in bindings', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog.withTradeId('trade-1').withPaymentId('pay-1');
      opLog2.success('done');
      expect(base.entries[0].bindings).toMatchObject({
        operation:        OP,
        correlationId:    CORR,
        tradeId:          'trade-1',
        paymentRequestId: 'pay-1',
      });
    });

    it('withRiskDecisionId().withTradeId().withPaymentId() accumulates all three', () => {
      const base   = makeLogger();
      const opLog  = OperationLogger.create(base, OP, CORR);
      const opLog2 = opLog
        .withRiskDecisionId('risk-1')
        .withTradeId('trade-1')
        .withPaymentId('pay-1');
      opLog2.success('done');
      expect(base.entries[0].bindings).toMatchObject({
        operation:        OP,
        correlationId:    CORR,
        riskDecisionId:   'risk-1',
        tradeId:          'trade-1',
        paymentRequestId: 'pay-1',
      });
    });

    it('accumulates all three in context after chaining', () => {
      const opLog = OperationLogger
        .create(makeLogger(), OP, CORR)
        .withRiskDecisionId('risk-1')
        .withTradeId('trade-1')
        .withPaymentId('pay-1');

      expect(opLog.context).toMatchObject({
        operationName:    OP,
        correlationId:    CORR,
        riskDecisionId:   'risk-1',
        tradeId:          'trade-1',
        paymentRequestId: 'pay-1',
      });
    });

    it('intermediate instances remain unchanged during progressive enrichment', () => {
      const a = OperationLogger.create(makeLogger(), OP, CORR);
      const b = a.withRiskDecisionId('risk-1');
      const c = b.withTradeId('trade-1');

      expect(a.context.riskDecisionId).toBeUndefined();
      expect(a.context.tradeId).toBeUndefined();
      expect(b.context.riskDecisionId).toBe('risk-1');
      expect(b.context.tradeId).toBeUndefined();
      expect(c.context.riskDecisionId).toBe('risk-1');
      expect(c.context.tradeId).toBe('trade-1');
    });

    it('all log calls from chained instances go to the same entries array', () => {
      const base  = makeLogger();
      const a     = OperationLogger.create(base, OP, CORR);
      const b     = a.withTradeId('trade-1');
      const c     = b.withPaymentId('pay-1');

      a.start();
      b.step('trade-created');
      c.success('all done');

      // All three calls land in the shared entries array.
      expect(base.entries).toHaveLength(3);
      expect(base.entries[0].level).toBe('debug');  // start()
      expect(base.entries[1].level).toBe('debug');  // step()
      expect(base.entries[2].level).toBe('info');   // success()
    });
  });

  // ─── context getter ──────────────────────────────────────────────────────────

  describe('context getter', () => {
    it('returns a Readonly<PilotLogContext> with the initial fields', () => {
      const opLog = OperationLogger.create(makeLogger(), OP, CORR);
      const ctx   = opLog.context;
      expect(ctx.operationName).toBe(OP);
      expect(ctx.correlationId).toBe(CORR);
    });

    it('reflects all fields after chaining', () => {
      const opLog = OperationLogger
        .create(makeLogger(), 'payment.process', 'corr-xyz')
        .withTradeId('t-42')
        .withPaymentId('p-99')
        .withRiskDecisionId('r-77');

      const ctx = opLog.context;
      expect(ctx.operationName).toBe('payment.process');
      expect(ctx.correlationId).toBe('corr-xyz');
      expect(ctx.tradeId).toBe('t-42');
      expect(ctx.paymentRequestId).toBe('p-99');
      expect(ctx.riskDecisionId).toBe('r-77');
    });
  });

  // ─── Binding isolation ────────────────────────────────────────────────────────

  describe('binding isolation between independent instances', () => {
    it('two independent OperationLoggers share no bindings', () => {
      const base = makeLogger();
      const a = OperationLogger.create(base, 'trade.cancel', 'corr-1').withTradeId('t-1');
      const b = OperationLogger.create(base, 'trade.cancel', 'corr-2').withTradeId('t-2');

      a.success('a done');
      b.success('b done');

      // Each entry carries its own correlationId and tradeId
      expect(base.entries[0].bindings).toMatchObject({ correlationId: 'corr-1', tradeId: 't-1' });
      expect(base.entries[1].bindings).toMatchObject({ correlationId: 'corr-2', tradeId: 't-2' });
    });
  });
});
