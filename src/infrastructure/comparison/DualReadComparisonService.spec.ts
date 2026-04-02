import { jest } from '@jest/globals';
import { DualReadComparisonService } from './DualReadComparisonService';
import { NoOpLegacyReader }          from './NoOpLegacyReader';
import { ILegacyReader }             from './ILegacyReader';
import { ILogger }                   from '../logging/Logger';
import { ComparisonResult }          from './model/ComparisonResult';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface TQuery  { id: string }
interface TResult { id: string; state: string; amount: number }

/** Minimal in-memory logger that captures calls for assertion. */
function makeLogger(): ILogger & {
  debugCalls: Array<{ msg: string; ctx: Record<string, unknown> }>;
  warnCalls:  Array<{ msg: string; ctx: Record<string, unknown> }>;
  errorCalls: Array<{ msg: string; ctx: Record<string, unknown> }>;
} {
  const debugCalls: Array<{ msg: string; ctx: Record<string, unknown> }> = [];
  const warnCalls:  Array<{ msg: string; ctx: Record<string, unknown> }> = [];
  const errorCalls: Array<{ msg: string; ctx: Record<string, unknown> }> = [];

  return {
    debugCalls, warnCalls, errorCalls,
    trace: () => {},
    debug: (msg, ctx = {}) => { debugCalls.push({ msg, ctx }); },
    info:  () => {},
    warn:  (msg, ctx = {}) => { warnCalls.push({ msg, ctx }); },
    error: (msg, ctx = {}) => { errorCalls.push({ msg, ctx }); },
    fatal: () => {},
    child: function() { return this; },
  };
}

/** Legacy reader that resolves with a fixed value. */
function makeReader(value: TResult | null): ILegacyReader<TQuery, TResult> {
  return { read: async () => value };
}

/** Legacy reader that throws with a given message. */
function makeThrowingReader(message = 'legacy error'): ILegacyReader<TQuery, TResult> {
  return {
    read: async () => { throw new Error(message); },
  };
}

const QUERY:   TQuery  = { id: 'trade-001' };
const RESULT:  TResult = { id: 'trade-001', state: 'COMPLETED', amount: 100 };
const LEGACY:  TResult = { ...RESULT };
const DIFF_LEGACY: TResult = { ...RESULT, state: 'PENDING' };

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('DualReadComparisonService', () => {

  // ── SKIPPED outcomes ────────────────────────────────────────────────────────

  describe('SKIPPED', () => {
    it('returns SKIPPED immediately when enabled is false', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(
        makeReader(LEGACY), logger, { enabled: false },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('SKIPPED');
    });

    it('does not call the legacy reader when enabled is false', async () => {
      const reader = makeReader(LEGACY);
      const spy = jest.spyOn(reader, 'read');
      const svc = new DualReadComparisonService(reader, makeLogger(), { enabled: false });
      await svc.compare(QUERY, RESULT);
      expect(spy).not.toHaveBeenCalled();
    });

    it('writes no log entries when SKIPPED', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(
        makeReader(LEGACY), logger, { enabled: false },
      );
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls).toHaveLength(0);
      expect(logger.warnCalls).toHaveLength(0);
      expect(logger.errorCalls).toHaveLength(0);
    });

    it('returns SKIPPED and does not call reader when sampled out (sampleRate: 0)', async () => {
      const reader = makeReader(LEGACY);
      const spy = jest.spyOn(reader, 'read');
      const svc = new DualReadComparisonService(reader, makeLogger(), { sampleRate: 0 });
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('SKIPPED');
      expect(spy).not.toHaveBeenCalled();
    });

    it('always runs the comparison when sampleRate is 1', async () => {
      const reader = makeReader(LEGACY);
      const spy = jest.spyOn(reader, 'read');
      const svc = new DualReadComparisonService(reader, makeLogger(), { sampleRate: 1 });
      await svc.compare(QUERY, RESULT);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('SKIPPED result has an empty diffs array', async () => {
      const svc = new DualReadComparisonService(
        makeReader(LEGACY), makeLogger(), { enabled: false },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs).toEqual([]);
    });

    it('SKIPPED result has no legacyLatencyMs', async () => {
      const svc = new DualReadComparisonService(
        makeReader(LEGACY), makeLogger(), { enabled: false },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.legacyLatencyMs).toBeUndefined();
    });
  });

  // ── MATCH outcomes ──────────────────────────────────────────────────────────

  describe('MATCH', () => {
    it('returns MATCH when both sides return equal results', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('MATCH');
    });

    it('MATCH has empty diffs array', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs).toEqual([]);
    });

    it('MATCH includes legacyLatencyMs', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(typeof result.legacyLatencyMs).toBe('number');
    });

    it('logs at debug level for MATCH', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(LEGACY), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls.length).toBeGreaterThanOrEqual(1);
      expect(logger.warnCalls).toHaveLength(0);
      expect(logger.errorCalls).toHaveLength(0);
    });

    it('includes label in the MATCH log context', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(LEGACY), logger, { label: 'trade-read' });
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls[0].ctx.label).toBe('trade-read');
    });

    it('includes correlationId in the MATCH log context when provided', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(LEGACY), logger);
      await svc.compare(QUERY, RESULT, 'corr-123');
      expect(logger.debugCalls[0].ctx.correlationId).toBe('corr-123');
    });
  });

  // ── MISMATCH outcomes ───────────────────────────────────────────────────────

  describe('MISMATCH', () => {
    it('returns MISMATCH when results differ', async () => {
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('MISMATCH');
    });

    it('MISMATCH diffs array contains the differing field', async () => {
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs.length).toBeGreaterThanOrEqual(1);
      expect(result.diffs.some(d => d.path === 'state')).toBe(true);
    });

    it('MISMATCH diff captures legacy and new values', async () => {
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      const stateDiff = result.diffs.find(d => d.path === 'state')!;
      expect(stateDiff.legacyValue).toBe('PENDING');
      expect(stateDiff.newValue).toBe('COMPLETED');
    });

    it('MISMATCH includes legacyLatencyMs', async () => {
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(typeof result.legacyLatencyMs).toBe('number');
    });

    it('logs at warn level for MISMATCH', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.warnCalls.length).toBeGreaterThanOrEqual(1);
      expect(logger.errorCalls).toHaveLength(0);
    });

    it('includes diffCount in the MISMATCH warn log context', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.warnCalls[0].ctx.diffCount).toBe(1);
    });

    it('includes diffs in the MISMATCH warn log context', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), logger);
      await svc.compare(QUERY, RESULT);
      expect(Array.isArray(logger.warnCalls[0].ctx.diffs)).toBe(true);
    });
  });

  // ── LEGACY_ERROR outcomes ───────────────────────────────────────────────────

  describe('LEGACY_ERROR', () => {
    it('returns LEGACY_ERROR when the legacy reader throws', async () => {
      const svc = new DualReadComparisonService(makeThrowingReader(), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('LEGACY_ERROR');
    });

    it('LEGACY_ERROR captures the error message', async () => {
      const svc = new DualReadComparisonService(
        makeThrowingReader('connectivity failure'), makeLogger(),
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.legacyError).toBe('connectivity failure');
    });

    it('LEGACY_ERROR has an empty diffs array', async () => {
      const svc = new DualReadComparisonService(makeThrowingReader(), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs).toEqual([]);
    });

    it('LEGACY_ERROR includes legacyLatencyMs', async () => {
      const svc = new DualReadComparisonService(makeThrowingReader(), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(typeof result.legacyLatencyMs).toBe('number');
    });

    it('logs at error level for LEGACY_ERROR', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeThrowingReader(), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.errorCalls.length).toBeGreaterThanOrEqual(1);
      expect(logger.warnCalls).toHaveLength(0);
    });

    it('captures legacyError from non-Error throws', async () => {
      const reader: ILegacyReader<TQuery, TResult> = {
        read: async () => { throw 'plain string error'; },
      };
      const svc = new DualReadComparisonService(reader, makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.legacyError).toBe('plain string error');
    });

    it('does not affect the new-platform result (compare returns LEGACY_ERROR, not throws)', async () => {
      const svc = new DualReadComparisonService(makeThrowingReader(), makeLogger());
      await expect(svc.compare(QUERY, RESULT)).resolves.toMatchObject({ type: 'LEGACY_ERROR' });
    });
  });

  // ── NULL / absent outcomes ──────────────────────────────────────────────────

  describe('NEW_ABSENT', () => {
    it('returns NEW_ABSENT when new result is null but legacy has a result', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, null);
      expect(result.type).toBe('NEW_ABSENT');
    });

    it('NEW_ABSENT has an empty diffs array', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, null);
      expect(result.diffs).toEqual([]);
    });

    it('logs at warn level for NEW_ABSENT', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(LEGACY), logger);
      await svc.compare(QUERY, null);
      expect(logger.warnCalls.length).toBeGreaterThanOrEqual(1);
    });

    it('NEW_ABSENT includes legacyLatencyMs', async () => {
      const svc = new DualReadComparisonService(makeReader(LEGACY), makeLogger());
      const result = await svc.compare(QUERY, null);
      expect(typeof result.legacyLatencyMs).toBe('number');
    });
  });

  describe('LEGACY_ABSENT', () => {
    it('returns LEGACY_ABSENT when legacy returns null but new has a result', async () => {
      const svc = new DualReadComparisonService(makeReader(null), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('LEGACY_ABSENT');
    });

    it('LEGACY_ABSENT has an empty diffs array', async () => {
      const svc = new DualReadComparisonService(makeReader(null), makeLogger());
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs).toEqual([]);
    });

    it('logs at debug level for LEGACY_ABSENT', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(null), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls.length).toBeGreaterThanOrEqual(1);
      expect(logger.warnCalls).toHaveLength(0);
    });

    it('NoOpLegacyReader always produces LEGACY_ABSENT when new result is non-null', async () => {
      const svc = new DualReadComparisonService(
        new NoOpLegacyReader<TQuery, TResult>(), makeLogger(),
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('LEGACY_ABSENT');
    });
  });

  describe('BOTH_ABSENT', () => {
    it('returns BOTH_ABSENT when both new and legacy results are null', async () => {
      const svc = new DualReadComparisonService(makeReader(null), makeLogger());
      const result = await svc.compare(QUERY, null);
      expect(result.type).toBe('BOTH_ABSENT');
    });

    it('BOTH_ABSENT has an empty diffs array', async () => {
      const svc = new DualReadComparisonService(makeReader(null), makeLogger());
      const result = await svc.compare(QUERY, null);
      expect(result.diffs).toEqual([]);
    });

    it('logs at debug level for BOTH_ABSENT', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(null), logger);
      await svc.compare(QUERY, null);
      expect(logger.debugCalls.length).toBeGreaterThanOrEqual(1);
      expect(logger.warnCalls).toHaveLength(0);
    });

    it('NoOpLegacyReader always produces BOTH_ABSENT when new result is null', async () => {
      const svc = new DualReadComparisonService(
        new NoOpLegacyReader<TQuery, TResult>(), makeLogger(),
      );
      const result = await svc.compare(QUERY, null);
      expect(result.type).toBe('BOTH_ABSENT');
    });
  });

  // ── Custom comparator ───────────────────────────────────────────────────────

  describe('custom comparator option', () => {
    it('uses the custom comparator instead of DualReadComparator', async () => {
      // Legacy has a different state, but comparator ignores state → MATCH
      const svc = new DualReadComparisonService(
        makeReader(DIFF_LEGACY),
        makeLogger(),
        { comparator: (legacy, newVal) => legacy.id === newVal.id },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('MATCH');
    });

    it('returns MISMATCH when custom comparator returns false', async () => {
      const svc = new DualReadComparisonService(
        makeReader(LEGACY),
        makeLogger(),
        { comparator: () => false },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('MISMATCH');
    });

    it('MISMATCH with custom comparator has empty diffs (no field breakdown)', async () => {
      const svc = new DualReadComparisonService(
        makeReader(LEGACY),
        makeLogger(),
        { comparator: () => false },
      );
      const result = await svc.compare(QUERY, RESULT);
      expect(result.diffs).toEqual([]);
    });
  });

  // ── Label and correlationId propagation ─────────────────────────────────────

  describe('label and correlationId in log context', () => {
    it('uses default label "dual-read" when no label is configured', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(null), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls[0].ctx.label).toBe('dual-read');
    });

    it('uses configured label in all log calls', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(
        makeThrowingReader(), logger, { label: 'wallet-read' },
      );
      await svc.compare(QUERY, RESULT);
      expect(logger.errorCalls[0].ctx.label).toBe('wallet-read');
    });

    it('omits correlationId from log context when not provided', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(null), logger);
      await svc.compare(QUERY, RESULT);
      expect(logger.debugCalls[0].ctx.correlationId).toBeUndefined();
    });

    it('includes correlationId in LEGACY_ERROR log context', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeThrowingReader(), logger);
      await svc.compare(QUERY, RESULT, 'corr-xyz');
      expect(logger.errorCalls[0].ctx.correlationId).toBe('corr-xyz');
    });

    it('includes correlationId in MISMATCH warn log context', async () => {
      const logger = makeLogger();
      const svc = new DualReadComparisonService(makeReader(DIFF_LEGACY), logger);
      await svc.compare(QUERY, RESULT, 'corr-abc');
      expect(logger.warnCalls[0].ctx.correlationId).toBe('corr-abc');
    });
  });

  // ── sampleRate clamping ──────────────────────────────────────────────────────

  describe('sampleRate clamping', () => {
    it('clamps sampleRate above 1 to 1 — always compares', async () => {
      const reader = makeReader(LEGACY);
      const spy = jest.spyOn(reader, 'read');
      const svc = new DualReadComparisonService(reader, makeLogger(), { sampleRate: 999 });
      await svc.compare(QUERY, RESULT);
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('clamps negative sampleRate to 0 — always skips', async () => {
      const reader = makeReader(LEGACY);
      const spy = jest.spyOn(reader, 'read');
      const svc = new DualReadComparisonService(reader, makeLogger(), { sampleRate: -5 });
      const result = await svc.compare(QUERY, RESULT);
      expect(result.type).toBe('SKIPPED');
      expect(spy).not.toHaveBeenCalled();
    });
  });

  // ── Result type conformance ──────────────────────────────────────────────────

  describe('ComparisonResult shape conformance', () => {
    const ALL_CASES: Array<[string, () => DualReadComparisonService<TQuery, TResult>, TResult | null]> = [
      ['MATCH',         () => new DualReadComparisonService(makeReader(LEGACY), makeLogger()),        RESULT],
      ['MISMATCH',      () => new DualReadComparisonService(makeReader(DIFF_LEGACY), makeLogger()),   RESULT],
      ['LEGACY_ERROR',  () => new DualReadComparisonService(makeThrowingReader(), makeLogger()),      RESULT],
      ['NEW_ABSENT',    () => new DualReadComparisonService(makeReader(LEGACY), makeLogger()),        null],
      ['LEGACY_ABSENT', () => new DualReadComparisonService(makeReader(null), makeLogger()),          RESULT],
      ['BOTH_ABSENT',   () => new DualReadComparisonService(makeReader(null), makeLogger()),          null],
      ['SKIPPED',       () => new DualReadComparisonService(makeReader(LEGACY), makeLogger(), { enabled: false }), RESULT],
    ];

    it.each(ALL_CASES)(
      '%s result always has a diffs array (never undefined)',
      async (_, makeService, newResult) => {
        const result: ComparisonResult = await makeService().compare(QUERY, newResult);
        expect(Array.isArray(result.diffs)).toBe(true);
      },
    );

    it.each(ALL_CASES)(
      '%s result always has a type property',
      async (_, makeService, newResult) => {
        const result: ComparisonResult = await makeService().compare(QUERY, newResult);
        expect(typeof result.type).toBe('string');
      },
    );
  });
});
