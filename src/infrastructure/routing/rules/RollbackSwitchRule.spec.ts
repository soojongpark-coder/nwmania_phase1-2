import { RollbackSwitchRule } from './RollbackSwitchRule';
import { RoutingContext }      from '../model/RoutingContext';
import { RoutingTarget }       from '../enums/RoutingTarget.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const FLAG = 'NEW_PLATFORM_ACTIVE';

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('RollbackSwitchRule', () => {

  // ─── ruleId and description ────────────────────────────────────────────────

  describe('identity', () => {
    it('ruleId follows the rollback-switch:<flagName> format', () => {
      const rule = new RollbackSwitchRule(FLAG);
      expect(rule.ruleId).toBe(`rollback-switch:${FLAG}`);
    });

    it('ruleId is stable across two instances with the same flag name', () => {
      expect(new RollbackSwitchRule(FLAG).ruleId)
        .toBe(new RollbackSwitchRule(FLAG).ruleId);
    });

    it('ruleId differs for different flag names', () => {
      expect(new RollbackSwitchRule('FLAG_A').ruleId)
        .not.toBe(new RollbackSwitchRule('FLAG_B').ruleId);
    });

    it('description is a non-empty string', () => {
      expect(new RollbackSwitchRule(FLAG).description.length).toBeGreaterThan(0);
    });

    it('description contains the flag name', () => {
      expect(new RollbackSwitchRule(FLAG).description).toContain(FLAG);
    });
  });

  // ─── SKIP — switch cleared ─────────────────────────────────────────────────

  describe('SKIP — flag present, switch cleared', () => {
    it('returns SKIP when the flag is present in featureFlags', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext({ featureFlags: new Set([FLAG]) }));
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when the flag is present alongside other flags', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set(['OTHER_FLAG', FLAG, 'YET_ANOTHER']) }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('is case-sensitive — exact flag name must match to produce SKIP', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      // Lower-cased flag does NOT match → rule fires, forcing legacy.
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set([FLAG.toLowerCase()]) }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });
  });

  // ─── ROUTE_TO LEGACY — switch fires ───────────────────────────────────────

  describe('ROUTE_TO LEGACY_PLATFORM — flag absent, rollback fires', () => {
    it('fires when featureFlags is undefined (flags were not resolved)', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext());     // no featureFlags field
      expect(result.type).toBe('ROUTE_TO');
    });

    it('fires when featureFlags is an empty set', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext({ featureFlags: new Set() }));
      expect(result.type).toBe('ROUTE_TO');
    });

    it('fires when featureFlags contains only unrelated flags', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set(['SOME_OTHER_FLAG', 'ANOTHER_FLAG']) }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });

    it('always routes to LEGACY_PLATFORM when firing', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext({ featureFlags: new Set() }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason contains the flag name when firing due to absent flag', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext({ featureFlags: new Set() }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(FLAG);
    });

    it('reason contains LEGACY_PLATFORM when firing', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(makeContext({ featureFlags: new Set() }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason distinguishes "flag not enabled" from "flags not resolved" case', () => {
      const rule = new RollbackSwitchRule(FLAG);

      const flagsAbsent    = rule.evaluate(makeContext({ featureFlags: new Set() }));
      const flagsUnresolved = rule.evaluate(makeContext());

      if (flagsAbsent.type !== 'ROUTE_TO') throw new Error();
      if (flagsUnresolved.type !== 'ROUTE_TO') throw new Error();

      // Both fire but with different reason text.
      expect(flagsAbsent.reason).not.toBe(flagsUnresolved.reason);
    });
  });

  // ─── Pure function / immutability ─────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls with the same context', () => {
      const rule = new RollbackSwitchRule(FLAG);
      const ctx  = makeContext({ featureFlags: new Set([FLAG]) });
      expect(rule.evaluate(ctx)).toEqual(rule.evaluate(ctx));
    });

    it('does not mutate the featureFlags set', () => {
      const rule  = new RollbackSwitchRule(FLAG);
      const flags = new Set([FLAG]);
      const ctx   = makeContext({ featureFlags: flags });
      rule.evaluate(ctx);
      expect(flags.size).toBe(1);
      expect(flags.has(FLAG)).toBe(true);
    });

    it('does not share state between independent instances', () => {
      const r1 = new RollbackSwitchRule('FLAG_A');
      const r2 = new RollbackSwitchRule('FLAG_B');

      // r1's flag present → r1 skips; r2's flag absent → r2 fires.
      const ctx = makeContext({ featureFlags: new Set(['FLAG_A']) });
      expect(r1.evaluate(ctx).type).toBe('SKIP');
      expect(r2.evaluate(ctx).type).toBe('ROUTE_TO');
    });
  });

  // ─── Integration with other context fields ─────────────────────────────────

  describe('context fields other than featureFlags are ignored', () => {
    it('does not fire when flag is present — even if game code is unknown', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set([FLAG]), gameCode: 'UNKNOWN_GAME' }),
      );
      expect(result.type).toBe('SKIP');
    });

    it('fires when flag is absent — even if environment would normally route to new platform', () => {
      const rule   = new RollbackSwitchRule(FLAG);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set(), environment: 'test' }),
      );
      expect(result.type).toBe('ROUTE_TO');
      if (result.type !== 'ROUTE_TO') throw new Error();
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });
});
