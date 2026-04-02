import { jest } from '@jest/globals';
import { RoutingPolicyEngine } from './RoutingPolicyEngine';
import { IRoutingRule }         from '../rules/IRoutingRule';
import { RoutingContext }        from '../model/RoutingContext';
import { RoutingRuleResult }     from '../rules/RoutingRuleResult';
import { RoutingTarget }         from '../enums/RoutingTarget.enum';

// ─── Stub helpers ─────────────────────────────────────────────────────────────

/** A rule that always returns SKIP — has no opinion on any context. */
function makeSkipRule(ruleId = 'skip-rule'): IRoutingRule {
  return { ruleId, evaluate: () => RoutingRuleResult.skip() };
}

/** A rule that always returns ROUTE_TO a fixed target with a fixed reason. */
function makeRouteRule(
  target:  RoutingTarget,
  reason:  string,
  ruleId = 'route-rule',
): IRoutingRule {
  return { ruleId, evaluate: () => RoutingRuleResult.routeTo(target, reason) };
}

/** A rule whose evaluate() is a jest.fn() — allows call-count assertions. */
function makeSpyRule(
  result: RoutingRuleResult,
  ruleId = 'spy-rule',
): IRoutingRule & { evaluate: jest.Mock } {
  return { ruleId, evaluate: jest.fn(() => result) };
}

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { correlationId: 'corr-engine-test', ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('RoutingPolicyEngine', () => {

  // ─── Empty rule list ───────────────────────────────────────────────────────

  describe('empty rule list', () => {
    it('returns the default target when no rules are provided', () => {
      const engine = new RoutingPolicyEngine([], RoutingTarget.LEGACY_PLATFORM);
      expect(engine.evaluate(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('marks the decision as isDefault: true', () => {
      const engine = new RoutingPolicyEngine([], RoutingTarget.LEGACY_PLATFORM);
      expect(engine.evaluate(makeContext()).isDefault).toBe(true);
    });

    it('ruleId is undefined for the default decision', () => {
      const engine = new RoutingPolicyEngine([], RoutingTarget.LEGACY_PLATFORM);
      expect(engine.evaluate(makeContext()).ruleId).toBeUndefined();
    });

    it('reason is a non-empty string for the default decision', () => {
      const engine = new RoutingPolicyEngine([], RoutingTarget.LEGACY_PLATFORM);
      expect(engine.evaluate(makeContext()).reason.length).toBeGreaterThan(0);
    });

    it('default target can be NEW_PLATFORM', () => {
      const engine = new RoutingPolicyEngine([], RoutingTarget.NEW_PLATFORM);
      expect(engine.evaluate(makeContext()).target).toBe(RoutingTarget.NEW_PLATFORM);
    });
  });

  // ─── All SKIP rules ────────────────────────────────────────────────────────

  describe('all SKIP rules', () => {
    it('returns the default when every rule returns SKIP', () => {
      const engine = new RoutingPolicyEngine(
        [makeSkipRule('r1'), makeSkipRule('r2'), makeSkipRule('r3')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      const decision = engine.evaluate(makeContext());
      expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
      expect(decision.isDefault).toBe(true);
    });

    it('ruleId is undefined when all rules SKIP', () => {
      const engine = new RoutingPolicyEngine(
        [makeSkipRule(), makeSkipRule()],
        RoutingTarget.LEGACY_PLATFORM,
      );
      expect(engine.evaluate(makeContext()).ruleId).toBeUndefined();
    });

    it('default reason mentions the default target', () => {
      const engine = new RoutingPolicyEngine([makeSkipRule()], RoutingTarget.LEGACY_PLATFORM);
      expect(engine.evaluate(makeContext()).reason).toContain(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Decisive ROUTE_TO rule ────────────────────────────────────────────────

  describe('ROUTE_TO rule', () => {
    it('returns the target from the matching rule', () => {
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'matched')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      expect(engine.evaluate(makeContext()).target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('isDefault is false when a rule explicitly fires', () => {
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'matched')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      expect(engine.evaluate(makeContext()).isDefault).toBe(false);
    });

    it('ruleId in decision matches the ruleId of the firing rule', () => {
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'matched', 'my-rule-id')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      expect(engine.evaluate(makeContext()).ruleId).toBe('my-rule-id');
    });

    it('reason in decision comes directly from the firing rule', () => {
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'game code MAPLE_STORY matched', 'r1')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      expect(engine.evaluate(makeContext()).reason).toBe('game code MAPLE_STORY matched');
    });
  });

  // ─── Priority ordering ─────────────────────────────────────────────────────

  describe('priority ordering', () => {
    it('first ROUTE_TO rule wins over a later ROUTE_TO rule', () => {
      const engine = new RoutingPolicyEngine(
        [
          makeRouteRule(RoutingTarget.NEW_PLATFORM,    'first rule',  'rule-1'),
          makeRouteRule(RoutingTarget.LEGACY_PLATFORM, 'second rule', 'rule-2'),
        ],
        RoutingTarget.LEGACY_PLATFORM,
      );
      const decision = engine.evaluate(makeContext());
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('rule-1');
    });

    it('subsequent rules do NOT run after a decisive rule fires', () => {
      const secondRule = makeSpyRule(
        RoutingRuleResult.routeTo(RoutingTarget.LEGACY_PLATFORM, 'should not run'),
        'rule-2',
      );
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'first fires', 'rule-1'), secondRule],
        RoutingTarget.LEGACY_PLATFORM,
      );
      engine.evaluate(makeContext());
      expect(secondRule.evaluate).not.toHaveBeenCalled();
    });

    it('all SKIP rules are evaluated before reaching the first decisive one', () => {
      const skip1 = makeSpyRule(RoutingRuleResult.skip(), 'skip-1');
      const skip2 = makeSpyRule(RoutingRuleResult.skip(), 'skip-2');
      const route = makeRouteRule(RoutingTarget.NEW_PLATFORM, 'third rule fires', 'rule-3');

      const engine = new RoutingPolicyEngine([skip1, skip2, route], RoutingTarget.LEGACY_PLATFORM);
      const decision = engine.evaluate(makeContext());

      expect(skip1.evaluate).toHaveBeenCalledTimes(1);
      expect(skip2.evaluate).toHaveBeenCalledTimes(1);
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('rule-3');
    });

    it('a SKIP followed by a ROUTE_TO returns the ROUTE_TO decision', () => {
      const engine = new RoutingPolicyEngine(
        [makeSkipRule('skip'), makeRouteRule(RoutingTarget.NEW_PLATFORM, 'second wins', 'second')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      const decision = engine.evaluate(makeContext());
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('second');
    });
  });

  // ─── Each rule receives the same context ──────────────────────────────────

  describe('context forwarding', () => {
    it('passes the full context to each rule', () => {
      const spyRule = makeSpyRule(RoutingRuleResult.skip(), 'spy');
      const engine  = new RoutingPolicyEngine([spyRule], RoutingTarget.LEGACY_PLATFORM);
      const ctx     = makeContext({ gameCode: 'MAPLE_STORY', environment: 'production' });

      engine.evaluate(ctx);

      expect(spyRule.evaluate).toHaveBeenCalledWith(ctx);
    });

    it('does not mutate the context while evaluating', () => {
      const engine = new RoutingPolicyEngine(
        [makeSkipRule(), makeRouteRule(RoutingTarget.NEW_PLATFORM, 'match', 'r')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      const ctx = makeContext({ gameCode: 'MAPLE_STORY' });
      engine.evaluate(ctx);
      expect(ctx.gameCode).toBe('MAPLE_STORY');
    });
  });

  // ─── Determinism ──────────────────────────────────────────────────────────

  describe('determinism', () => {
    it('returns identical decisions on repeated evaluations with the same context', () => {
      const engine = new RoutingPolicyEngine(
        [makeRouteRule(RoutingTarget.NEW_PLATFORM, 'matched', 'r1')],
        RoutingTarget.LEGACY_PLATFORM,
      );
      const ctx = makeContext({ gameCode: 'MAPLE_STORY' });
      expect(engine.evaluate(ctx)).toEqual(engine.evaluate(ctx));
    });
  });
});
