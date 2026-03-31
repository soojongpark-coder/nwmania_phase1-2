import { FeatureFlagRoutingRule } from './FeatureFlagRoutingRule';
import { RoutingContext }          from '../model/RoutingContext';
import { RoutingTarget }           from '../enums/RoutingTarget.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const FLAG_NAME = 'NEW_PLATFORM_ROUTING_ENABLED';

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('FeatureFlagRoutingRule', () => {

  // ─── ruleId ────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('includes the flag name in the ruleId', () => {
      const rule = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      expect(rule.ruleId).toBe(`feature-flag-routing:${FLAG_NAME}`);
    });

    it('ruleId is stable across multiple instances with the same flag name', () => {
      const r1 = new FeatureFlagRoutingRule('FLAG_A', RoutingTarget.NEW_PLATFORM);
      const r2 = new FeatureFlagRoutingRule('FLAG_A', RoutingTarget.NEW_PLATFORM);
      expect(r1.ruleId).toBe(r2.ruleId);
    });

    it('ruleId differs for different flag names', () => {
      const r1 = new FeatureFlagRoutingRule('FLAG_A', RoutingTarget.NEW_PLATFORM);
      const r2 = new FeatureFlagRoutingRule('FLAG_B', RoutingTarget.NEW_PLATFORM);
      expect(r1.ruleId).not.toBe(r2.ruleId);
    });

    it('exposes a non-empty description', () => {
      expect(
        new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM).description,
      ).toBeTruthy();
    });

    it('description contains the flag name', () => {
      const rule = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      expect(rule.description).toContain(FLAG_NAME);
    });
  });

  // ─── SKIP ──────────────────────────────────────────────────────────────────

  describe('SKIP — no opinion', () => {
    it('returns SKIP when featureFlags is absent from context', () => {
      const rule = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      expect(rule.evaluate(makeContext()).type).toBe('SKIP');
    });

    it('returns SKIP when featureFlags is an empty set', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set() }));
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when featureFlags does not contain the configured flag', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set(['OTHER_FLAG']) }));
      expect(result.type).toBe('SKIP');
    });

    it('is case-sensitive — slightly different flag name casing returns SKIP', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set([FLAG_NAME.toLowerCase()]) }),
      );
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── ROUTE_TO ──────────────────────────────────────────────────────────────

  describe('ROUTE_TO — decisive routing', () => {
    it('returns ROUTE_TO when featureFlags contains the configured flag', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set([FLAG_NAME]) }));
      expect(result.type).toBe('ROUTE_TO');
    });

    it('routes to NEW_PLATFORM when configured with that target', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set([FLAG_NAME]) }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when configured with that target (kill-switch)', () => {
      const rule   = new FeatureFlagRoutingRule('ROUTING_FORCE_LEGACY', RoutingTarget.LEGACY_PLATFORM);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set(['ROUTING_FORCE_LEGACY']) }),
      );
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason contains the flag name', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set([FLAG_NAME]) }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(FLAG_NAME);
    });

    it('reason contains the routing target', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ featureFlags: new Set([FLAG_NAME]) }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(RoutingTarget.NEW_PLATFORM);
    });

    it('fires when the flag is present among multiple flags', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(
        makeContext({ featureFlags: new Set(['OTHER_FLAG', FLAG_NAME, 'ANOTHER_FLAG']) }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });

    it('ignores other context fields — only featureFlags is checked', () => {
      const rule   = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(
        makeContext({
          featureFlags: new Set([FLAG_NAME]),
          gameCode:     'UNKNOWN',
          environment:  'production',
        }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });
  });

  // ─── Pure function ─────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const ctx  = makeContext({ featureFlags: new Set([FLAG_NAME]) });
      expect(rule.evaluate(ctx)).toEqual(rule.evaluate(ctx));
    });

    it('does not mutate the context', () => {
      const rule  = new FeatureFlagRoutingRule(FLAG_NAME, RoutingTarget.NEW_PLATFORM);
      const flags = new Set([FLAG_NAME]);
      const ctx   = makeContext({ featureFlags: flags });
      rule.evaluate(ctx);
      expect(flags.has(FLAG_NAME)).toBe(true);
      expect(flags.size).toBe(1);
    });
  });
});
