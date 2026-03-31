import { EnvironmentRoutingRule } from './EnvironmentRoutingRule';
import { RoutingContext }          from '../model/RoutingContext';
import { RoutingTarget }           from '../enums/RoutingTarget.enum';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const DEV_ENVS = new Set(['test', 'development']);

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('EnvironmentRoutingRule', () => {

  // ─── ruleId ────────────────────────────────────────────────────────────────

  describe('ruleId', () => {
    it('has the stable ruleId "environment-routing"', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      expect(rule.ruleId).toBe('environment-routing');
    });

    it('ruleId is the same regardless of configured environments or target', () => {
      const r1 = new EnvironmentRoutingRule(new Set(['test']),       RoutingTarget.NEW_PLATFORM);
      const r2 = new EnvironmentRoutingRule(new Set(['production']), RoutingTarget.LEGACY_PLATFORM);
      expect(r1.ruleId).toBe(r2.ruleId);
    });

    it('exposes a non-empty description', () => {
      expect(
        new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM).description,
      ).toBeTruthy();
    });

    it('description contains the configured environment names', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      expect(rule.description).toContain('test');
      expect(rule.description).toContain('development');
    });
  });

  // ─── SKIP ──────────────────────────────────────────────────────────────────

  describe('SKIP — no opinion', () => {
    it('returns SKIP when environment is absent', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      expect(rule.evaluate(makeContext()).type).toBe('SKIP');
    });

    it('returns SKIP when environment does not match', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'production' }));
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP when the match set is empty', () => {
      const rule   = new EnvironmentRoutingRule(new Set(), RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'test' }));
      expect(result.type).toBe('SKIP');
    });

    it('is case-sensitive — mismatched casing returns SKIP', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'TEST' }));
      expect(result.type).toBe('SKIP');
    });

    it('returns SKIP for staging when only test/development are configured', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'staging' }));
      expect(result.type).toBe('SKIP');
    });
  });

  // ─── ROUTE_TO ──────────────────────────────────────────────────────────────

  describe('ROUTE_TO — decisive routing', () => {
    it('returns ROUTE_TO when environment is in the match set', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'test' }));
      expect(result.type).toBe('ROUTE_TO');
    });

    it('routes to NEW_PLATFORM when configured with that target', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'development' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when configured with that target', () => {
      const rule   = new EnvironmentRoutingRule(new Set(['production']), RoutingTarget.LEGACY_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'production' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('reason contains the matched environment', () => {
      const rule   = new EnvironmentRoutingRule(new Set(['staging']), RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'staging' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain('staging');
    });

    it('reason contains the routing target', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(makeContext({ environment: 'test' }));
      if (result.type !== 'ROUTE_TO') throw new Error('Expected ROUTE_TO');
      expect(result.reason).toContain(RoutingTarget.NEW_PLATFORM);
    });

    it('matches every environment in the configured set', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      expect(rule.evaluate(makeContext({ environment: 'test' })).type).toBe('ROUTE_TO');
      expect(rule.evaluate(makeContext({ environment: 'development' })).type).toBe('ROUTE_TO');
    });

    it('ignores other context fields — only environment is checked', () => {
      const rule   = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const result = rule.evaluate(
        makeContext({ environment: 'test', gameCode: 'UNKNOWN', productType: 'ACCOUNT' }),
      );
      expect(result.type).toBe('ROUTE_TO');
    });
  });

  // ─── Pure function ─────────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const ctx  = makeContext({ environment: 'test' });
      expect(rule.evaluate(ctx)).toEqual(rule.evaluate(ctx));
    });

    it('does not mutate the context', () => {
      const rule = new EnvironmentRoutingRule(DEV_ENVS, RoutingTarget.NEW_PLATFORM);
      const ctx  = makeContext({ environment: 'test' });
      rule.evaluate(ctx);
      expect(ctx.environment).toBe('test');
    });
  });
});
