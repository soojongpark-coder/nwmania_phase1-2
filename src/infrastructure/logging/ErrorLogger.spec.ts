/**
 * ErrorLogger tests.
 *
 * Verifies that the logging strategy (level, stack inclusion, category)
 * is applied correctly for each error class, and that the built log entry
 * contains all required fields.
 *
 * No I/O — ILogger is mocked.
 */
import { ErrorLogger } from './ErrorLogger';
import { ILogger } from './Logger';
import {
  InvalidStateTransitionException,
  ConcurrencyConflictException,
  DomainInvariantException,
} from '../../shared/domain/exceptions/DomainException';
import {
  NotFoundException,
  ValidationException,
  ConflictException,
} from '../../shared/domain/exceptions/ApplicationException';
import {
  DatabaseException,
  EventBusException,
} from '../../shared/domain/exceptions/InfrastructureException';

// ─── Mock logger ──────────────────────────────────────────────────────────────

function makeMockLogger(): ILogger & { calls: { level: string; msg: string; ctx: unknown }[] } {
  const calls: { level: string; msg: string; ctx: unknown }[] = [];

  const mkLevel = (level: string) =>
    (msg: string, ctx?: Record<string, unknown>) => calls.push({ level, msg, ctx });

  return {
    calls,
    trace: mkLevel('trace'),
    debug: mkLevel('debug'),
    info: mkLevel('info'),
    warn: mkLevel('warn'),
    error: mkLevel('error'),
    fatal: mkLevel('fatal'),
    child: function () { return this; },
  };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('ErrorLogger.classify', () => {
  const sut = new ErrorLogger();

  it('should classify DomainException as warn / no stack / domain', () => {
    const strategy = sut.classify(new InvalidStateTransitionException('Trade', 'A', 'B'));
    expect(strategy).toEqual({ level: 'warn', includeStack: false, category: 'domain' });
  });

  it('should classify ConcurrencyConflictException as warn / no stack / domain', () => {
    const strategy = sut.classify(new ConcurrencyConflictException('Wallet', '1'));
    expect(strategy).toEqual({ level: 'warn', includeStack: false, category: 'domain' });
  });

  it('should classify ApplicationException as warn / no stack / application', () => {
    const strategy = sut.classify(new NotFoundException('Trade', '1'));
    expect(strategy).toEqual({ level: 'warn', includeStack: false, category: 'application' });
  });

  it('should classify DatabaseException as error / with stack / infrastructure', () => {
    const strategy = sut.classify(new DatabaseException('trades.insert'));
    expect(strategy).toEqual({ level: 'error', includeStack: true, category: 'infrastructure' });
  });

  it('should classify EventBusException as FATAL / with stack / infrastructure', () => {
    const strategy = sut.classify(new EventBusException('trade.trade.completed'));
    expect(strategy).toEqual({ level: 'fatal', includeStack: true, category: 'infrastructure' });
  });

  it('should classify unknown errors as error / with stack / unknown', () => {
    const strategy = sut.classify(new Error('random'));
    expect(strategy).toEqual({ level: 'error', includeStack: true, category: 'unknown' });
  });

  it('should classify non-Error values as error / with stack / unknown', () => {
    const strategy = sut.classify('string error');
    expect(strategy).toEqual({ level: 'error', includeStack: true, category: 'unknown' });
  });
});

describe('ErrorLogger.buildEntry', () => {
  const sut = new ErrorLogger();

  it('should build a correct entry for a DomainException', () => {
    const err = new DomainInvariantException('Money', 'negative amount');
    const entry = sut.buildEntry(err);
    expect(entry.errorCode).toBe('DOMAIN_INVARIANT_VIOLATED');
    expect(entry.httpStatus).toBe(422);
    expect(entry.category).toBe('domain');
    expect(entry.errorType).toBe('DomainInvariantException');
    expect(entry.message).toContain('negative amount');
    // Domain errors must NOT include stack
    expect(entry.stack).toBeUndefined();
  });

  it('should build a correct entry for an ApplicationException', () => {
    const err = new ConflictException('Wallet', 'usr_1');
    const entry = sut.buildEntry(err);
    expect(entry.errorCode).toBe('CONFLICT');
    expect(entry.httpStatus).toBe(409);
    expect(entry.category).toBe('application');
    expect(entry.stack).toBeUndefined();
  });

  it('should include stack for InfrastructureException', () => {
    const err = new DatabaseException('wallets.insert', new Error('PG timeout'));
    const entry = sut.buildEntry(err);
    expect(entry.errorCode).toBe('DATABASE_ERROR');
    expect(entry.category).toBe('infrastructure');
    // Stack must be present for infra errors
    expect(entry.stack).toBeDefined();
  });

  it('should include correlationId and requestId fields', () => {
    const entry = sut.buildEntry(new NotFoundException('Trade', '1'));
    expect(typeof entry.correlationId).toBe('string');
    expect(typeof entry.requestId).toBe('string');
  });

  it('should build a correct entry for an unknown error', () => {
    const err = new Error('something exploded');
    const entry = sut.buildEntry(err);
    expect(entry.errorCode).toBe('UNKNOWN_ERROR');
    expect(entry.category).toBe('unknown');
    expect(entry.httpStatus).toBe(500);
    expect(entry.stack).toBeDefined();
  });

  it('should handle non-Error thrown values', () => {
    const entry = sut.buildEntry('just a string');
    expect(entry.errorCode).toBe('UNKNOWN_ERROR');
    expect(entry.message).toBe('just a string');
    expect(entry.stack).toBeUndefined();
  });
});

describe('ErrorLogger.log', () => {
  it('should call warn for a DomainException', () => {
    const mockLog = makeMockLogger();
    const sut = new ErrorLogger(mockLog);
    sut.log(new InvalidStateTransitionException('Trade', 'A', 'B'), mockLog);
    expect(mockLog.calls).toHaveLength(1);
    expect(mockLog.calls[0].level).toBe('warn');
  });

  it('should call error for a DatabaseException', () => {
    const mockLog = makeMockLogger();
    const sut = new ErrorLogger(mockLog);
    sut.log(new DatabaseException('trades.insert'), mockLog);
    expect(mockLog.calls[0].level).toBe('error');
  });

  it('should call fatal for an EventBusException', () => {
    const mockLog = makeMockLogger();
    const sut = new ErrorLogger(mockLog);
    sut.log(new EventBusException('trade.trade.completed'), mockLog);
    expect(mockLog.calls[0].level).toBe('fatal');
  });

  it('should call error for an unknown error', () => {
    const mockLog = makeMockLogger();
    const sut = new ErrorLogger(mockLog);
    sut.log(new Error('kaboom'), mockLog);
    expect(mockLog.calls[0].level).toBe('error');
  });

  it('should use the provided contextLogger, not root logger', () => {
    const contextLog = makeMockLogger();
    const rootLog = makeMockLogger();
    const sut = new ErrorLogger(rootLog);
    sut.log(new NotFoundException('Trade', '1'), contextLog);
    expect(contextLog.calls).toHaveLength(1);
    expect(rootLog.calls).toHaveLength(0);
  });

  it('should fall back to root logger when no contextLogger is provided', () => {
    const rootLog = makeMockLogger();
    const sut = new ErrorLogger(rootLog);
    sut.log(new ValidationException('bad input'));
    expect(rootLog.calls).toHaveLength(1);
  });
});
