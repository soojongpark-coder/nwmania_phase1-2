import { StaticRoutingPolicyService } from './StaticRoutingPolicyService';
import { RoutingTarget }               from './enums/RoutingTarget.enum';
import { RoutingContext }               from './model/RoutingContext';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeContext(overrides: Partial<RoutingContext> = {}): RoutingContext {
  return { correlationId: 'corr-static-test', ...overrides };
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('StaticRoutingPolicyService', () => {

  // ─── Empty / default config ────────────────────────────────────────────────

  describe('empty config', () => {
    it('routes everything to LEGACY_PLATFORM by default', () => {
      const service = new StaticRoutingPolicyService({});
      expect(service.route(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('default decision is marked isDefault: true', () => {
      const service = new StaticRoutingPolicyService({});
      expect(service.route(makeContext()).isDefault).toBe(true);
    });

    it('reason is always a non-empty string', () => {
      const service = new StaticRoutingPolicyService({});
      expect(service.route(makeContext()).reason.length).toBeGreaterThan(0);
    });

    it('ruleId is undefined for the default decision', () => {
      const service = new StaticRoutingPolicyService({});
      expect(service.route(makeContext()).ruleId).toBeUndefined();
    });

    it('custom defaultTarget overrides the built-in LEGACY_PLATFORM default', () => {
      const service = new StaticRoutingPolicyService({
        defaultTarget: RoutingTarget.NEW_PLATFORM,
      });
      expect(service.route(makeContext()).target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('no-argument constructor is valid — same as empty config', () => {
      const service = new StaticRoutingPolicyService();
      expect(service.route(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Rollback switches ────────────────────────────────────────────────────

  describe('rollbackSwitches', () => {
    describe('single switch', () => {
      const service = new StaticRoutingPolicyService({
        rollbackSwitches:        ['NEW_PLATFORM_ACTIVE'],
        newPlatformEnvironments: ['test'],
        newPlatformGameCodes:    ['MAPLE_STORY'],
      });

      it('routes to LEGACY_PLATFORM when the switch flag is absent', () => {
        expect(
          service.route(makeContext({ featureFlags: new Set() })).target,
        ).toBe(RoutingTarget.LEGACY_PLATFORM);
      });

      it('routes to LEGACY_PLATFORM when featureFlags is undefined (flags not resolved)', () => {
        expect(
          service.route(makeContext()).target,   // no featureFlags at all
        ).toBe(RoutingTarget.LEGACY_PLATFORM);
      });

      it('allows normal routing when the switch flag is present', () => {
        // With the switch cleared, environment rule should fire next.
        expect(
          service.route(makeContext({
            featureFlags: new Set(['NEW_PLATFORM_ACTIVE']),
            environment:  'test',
          })).target,
        ).toBe(RoutingTarget.NEW_PLATFORM);
      });

      it('ruleId is rollback-switch:<flagName> when the switch fires', () => {
        const decision = service.route(makeContext({ featureFlags: new Set() }));
        expect(decision.ruleId).toBe('rollback-switch:NEW_PLATFORM_ACTIVE');
      });

      it('isDefault is false when the rollback switch fires', () => {
        const decision = service.route(makeContext({ featureFlags: new Set() }));
        expect(decision.isDefault).toBe(false);
      });

      it('switch fires even when environment would route to new platform', () => {
        // The rollback switch (priority 0) beats the environment rule (priority 1).
        const decision = service.route(
          makeContext({ featureFlags: new Set(), environment: 'test' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:NEW_PLATFORM_ACTIVE');
      });

      it('switch fires even when game code would route to new platform', () => {
        const decision = service.route(
          makeContext({ featureFlags: new Set(), gameCode: 'MAPLE_STORY' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:NEW_PLATFORM_ACTIVE');
      });
    });

    describe('multiple independent switches', () => {
      const service = new StaticRoutingPolicyService({
        rollbackSwitches:     ['SWITCH_A', 'SWITCH_B'],
        newPlatformGameCodes: ['MAPLE_STORY'],
      });

      it('fires on the first absent switch — SWITCH_A absent, SWITCH_B present', () => {
        const decision = service.route(
          makeContext({ featureFlags: new Set(['SWITCH_B']), gameCode: 'MAPLE_STORY' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH_A');
      });

      it('fires on the second absent switch — SWITCH_A present, SWITCH_B absent', () => {
        const decision = service.route(
          makeContext({ featureFlags: new Set(['SWITCH_A']), gameCode: 'MAPLE_STORY' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH_B');
      });

      it('allows normal routing only when ALL switches are cleared', () => {
        const decision = service.route(
          makeContext({
            featureFlags: new Set(['SWITCH_A', 'SWITCH_B']),
            gameCode:     'MAPLE_STORY',
          }),
        );
        expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
        expect(decision.ruleId).toBe('game-code-routing');
      });

      it('fires when featureFlags is completely absent — both switches fire, first wins', () => {
        const decision = service.route(makeContext({ gameCode: 'MAPLE_STORY' }));
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH_A');
      });
    });

    describe('rollback switch vs. all other rule types', () => {
      it('rollback switch beats environment rule', () => {
        const service = new StaticRoutingPolicyService({
          rollbackSwitches:        ['SWITCH'],
          newPlatformEnvironments: ['production'],
        });
        const decision = service.route(
          makeContext({ featureFlags: new Set(), environment: 'production' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH');
      });

      it('rollback switch beats feature flag routing rule', () => {
        const service = new StaticRoutingPolicyService({
          rollbackSwitches:        ['SWITCH'],
          newPlatformFeatureFlags: ['ROUTING_ENABLED'],
        });
        // ROUTING_ENABLED is present but SWITCH is absent → rollback wins.
        const decision = service.route(
          makeContext({ featureFlags: new Set(['ROUTING_ENABLED']) }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH');
      });

      it('rollback switch beats game code rule', () => {
        const service = new StaticRoutingPolicyService({
          rollbackSwitches:     ['SWITCH'],
          newPlatformGameCodes: ['MAPLE_STORY'],
        });
        const decision = service.route(
          makeContext({ featureFlags: new Set(), gameCode: 'MAPLE_STORY' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH');
      });

      it('rollback switch beats product type rule', () => {
        const service = new StaticRoutingPolicyService({
          rollbackSwitches:        ['SWITCH'],
          newPlatformProductTypes: ['GOLD'],
        });
        const decision = service.route(
          makeContext({ featureFlags: new Set(), productType: 'GOLD' }),
        );
        expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
        expect(decision.ruleId).toBe('rollback-switch:SWITCH');
      });
    });

    describe('no rollbackSwitches configured', () => {
      it('omitting rollbackSwitches entirely adds no rules', () => {
        // Behaviour is identical to Phase 1 — no rollback switch in config.
        const service = new StaticRoutingPolicyService({
          newPlatformGameCodes: ['MAPLE_STORY'],
        });
        expect(
          service.route(makeContext({ gameCode: 'MAPLE_STORY' })).target,
        ).toBe(RoutingTarget.NEW_PLATFORM);
      });

      it('empty rollbackSwitches array adds no rules', () => {
        const service = new StaticRoutingPolicyService({
          rollbackSwitches:     [],
          newPlatformGameCodes: ['MAPLE_STORY'],
        });
        expect(
          service.route(makeContext({ gameCode: 'MAPLE_STORY' })).target,
        ).toBe(RoutingTarget.NEW_PLATFORM);
      });
    });
  });

  // ─── Environment routing ───────────────────────────────────────────────────

  describe('newPlatformEnvironments', () => {
    const service = new StaticRoutingPolicyService({
      newPlatformEnvironments: ['test', 'development'],
    });

    it('routes test environment to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ environment: 'test' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes development environment to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ environment: 'development' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('does NOT route production to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ environment: 'production' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('does NOT route staging when not configured', () => {
      expect(service.route(makeContext({ environment: 'staging' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('decision is not default when the environment rule fires', () => {
      expect(service.route(makeContext({ environment: 'test' })).isDefault).toBe(false);
    });

    it('ruleId is "environment-routing" when the rule fires', () => {
      expect(service.route(makeContext({ environment: 'test' })).ruleId)
        .toBe('environment-routing');
    });
  });

  describe('legacyEnvironments', () => {
    it('explicitly routes the configured environment to LEGACY_PLATFORM', () => {
      const service = new StaticRoutingPolicyService({
        legacyEnvironments: ['production'],
        defaultTarget:      RoutingTarget.NEW_PLATFORM, // would otherwise go new
      });
      expect(service.route(makeContext({ environment: 'production' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Feature flag routing ──────────────────────────────────────────────────

  describe('newPlatformFeatureFlags', () => {
    const service = new StaticRoutingPolicyService({
      newPlatformFeatureFlags: ['NEW_PLATFORM_ROUTING_ENABLED'],
    });

    it('routes to NEW_PLATFORM when the feature flag is enabled', () => {
      const ctx = makeContext({ featureFlags: new Set(['NEW_PLATFORM_ROUTING_ENABLED']) });
      expect(service.route(ctx).target).toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when the feature flag is absent', () => {
      expect(service.route(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('routes to LEGACY_PLATFORM when featureFlags is empty', () => {
      const ctx = makeContext({ featureFlags: new Set() });
      expect(service.route(ctx).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('ruleId contains the flag name', () => {
      const ctx = makeContext({ featureFlags: new Set(['NEW_PLATFORM_ROUTING_ENABLED']) });
      expect(service.route(ctx).ruleId).toContain('NEW_PLATFORM_ROUTING_ENABLED');
    });
  });

  describe('legacyFeatureFlags', () => {
    it('explicitly routes to LEGACY_PLATFORM when the kill-switch flag is enabled', () => {
      const service = new StaticRoutingPolicyService({
        legacyFeatureFlags: ['ROUTING_FORCE_LEGACY'],
        defaultTarget:      RoutingTarget.NEW_PLATFORM,
      });
      const ctx = makeContext({ featureFlags: new Set(['ROUTING_FORCE_LEGACY']) });
      expect(service.route(ctx).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Game code routing ─────────────────────────────────────────────────────

  describe('newPlatformGameCodes', () => {
    const service = new StaticRoutingPolicyService({
      newPlatformGameCodes: ['MAPLE_STORY', 'LOST_ARK', 'LINEAGE_W'],
    });

    it('routes MAPLE_STORY to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ gameCode: 'MAPLE_STORY' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes LOST_ARK to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ gameCode: 'LOST_ARK' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes unconfigured game code to LEGACY_PLATFORM (default)', () => {
      expect(service.route(makeContext({ gameCode: 'UNKNOWN_GAME' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('routes absent game code to LEGACY_PLATFORM (default)', () => {
      expect(service.route(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('ruleId is "game-code-routing" when the rule fires', () => {
      expect(service.route(makeContext({ gameCode: 'MAPLE_STORY' })).ruleId)
        .toBe('game-code-routing');
    });
  });

  describe('legacyGameCodes', () => {
    it('explicitly routes the configured game code to LEGACY_PLATFORM', () => {
      const service = new StaticRoutingPolicyService({
        legacyGameCodes: ['LINEAGE'],
        defaultTarget:   RoutingTarget.NEW_PLATFORM,
      });
      expect(service.route(makeContext({ gameCode: 'LINEAGE' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Product type routing ──────────────────────────────────────────────────

  describe('newPlatformProductTypes', () => {
    const service = new StaticRoutingPolicyService({
      newPlatformProductTypes: ['ITEM', 'GOLD'],
    });

    it('routes ITEM product type to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ productType: 'ITEM' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes GOLD product type to NEW_PLATFORM', () => {
      expect(service.route(makeContext({ productType: 'GOLD' })).target)
        .toBe(RoutingTarget.NEW_PLATFORM);
    });

    it('routes unconfigured product type to LEGACY_PLATFORM', () => {
      expect(service.route(makeContext({ productType: 'ACCOUNT' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('ruleId is "product-type-routing" when the rule fires', () => {
      expect(service.route(makeContext({ productType: 'ITEM' })).ruleId)
        .toBe('product-type-routing');
    });
  });

  describe('legacyProductTypes', () => {
    it('explicitly routes the configured product type to LEGACY_PLATFORM', () => {
      const service = new StaticRoutingPolicyService({
        legacyProductTypes: ['ACCOUNT'],
        defaultTarget:      RoutingTarget.NEW_PLATFORM,
      });
      expect(service.route(makeContext({ productType: 'ACCOUNT' })).target)
        .toBe(RoutingTarget.LEGACY_PLATFORM);
    });
  });

  // ─── Priority ordering ─────────────────────────────────────────────────────

  describe('priority ordering', () => {
    it('environment rule (new) beats game code rule', () => {
      // Game code MAPLE_STORY is new-platform, but dev/test environment rules
      // are evaluated first so the environment signal dominates.
      const service = new StaticRoutingPolicyService({
        newPlatformEnvironments: ['development'],
        newPlatformGameCodes:    ['MAPLE_STORY'],
      });
      const decision = service.route(
        makeContext({ environment: 'development', gameCode: 'MAPLE_STORY' }),
      );
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('environment-routing');
    });

    it('environment rule (legacy) beats game code rule (new)', () => {
      // Production is pinned to legacy, even though the game code would send to new.
      const service = new StaticRoutingPolicyService({
        legacyEnvironments:   ['production'],
        newPlatformGameCodes: ['MAPLE_STORY'],
      });
      expect(
        service.route(makeContext({ environment: 'production', gameCode: 'MAPLE_STORY' })).target,
      ).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('feature flag rule beats game code rule', () => {
      // Global new-platform flag fires before game-code rule.
      const service = new StaticRoutingPolicyService({
        newPlatformFeatureFlags: ['GLOBAL_ROUTING_OVERRIDE'],
        legacyGameCodes:         ['MAPLE_STORY'],
      });
      const decision = service.route(
        makeContext({ gameCode: 'MAPLE_STORY', featureFlags: new Set(['GLOBAL_ROUTING_OVERRIDE']) }),
      );
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toContain('GLOBAL_ROUTING_OVERRIDE');
    });

    it('game code rule beats product type rule', () => {
      // MAPLE_STORY → new; ACCOUNT product type → legacy; game code wins.
      const service = new StaticRoutingPolicyService({
        newPlatformGameCodes: ['MAPLE_STORY'],
        legacyProductTypes:   ['ACCOUNT'],
      });
      const decision = service.route(
        makeContext({ gameCode: 'MAPLE_STORY', productType: 'ACCOUNT' }),
      );
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('game-code-routing');
    });

    it('product type rule is the last resort before the default', () => {
      const service = new StaticRoutingPolicyService({
        newPlatformProductTypes: ['GOLD'],
      });
      // No environment, no feature flag, no game code — only product type matches.
      const decision = service.route(makeContext({ productType: 'GOLD' }));
      expect(decision.target).toBe(RoutingTarget.NEW_PLATFORM);
      expect(decision.ruleId).toBe('product-type-routing');
    });
  });

  // ─── Multiple signals ──────────────────────────────────────────────────────

  describe('multiple signals in context', () => {
    it('first matching rule wins when all signals match something', () => {
      const service = new StaticRoutingPolicyService({
        newPlatformEnvironments: ['development'],
        newPlatformGameCodes:    ['MAPLE_STORY'],
        newPlatformProductTypes: ['GOLD'],
      });
      const decision = service.route(
        makeContext({ environment: 'development', gameCode: 'MAPLE_STORY', productType: 'GOLD' }),
      );
      // All three would match — environment rule fires first.
      expect(decision.ruleId).toBe('environment-routing');
    });

    it('routes to default when no signals match any rule', () => {
      const service = new StaticRoutingPolicyService({
        newPlatformEnvironments: ['development'],
        newPlatformGameCodes:    ['MAPLE_STORY'],
      });
      expect(service.route(makeContext()).target).toBe(RoutingTarget.LEGACY_PLATFORM);
    });

    it('routes correctly even when all four signal types are present', () => {
      const service = new StaticRoutingPolicyService({
        legacyEnvironments:   ['production'],  // environment fires first → LEGACY
        newPlatformGameCodes: ['MAPLE_STORY'],
      });
      const decision = service.route(
        makeContext({
          environment:  'production',
          gameCode:     'MAPLE_STORY',
          productType:  'GOLD',
          featureFlags: new Set(['SOME_FLAG']),
        }),
      );
      expect(decision.target).toBe(RoutingTarget.LEGACY_PLATFORM);
      expect(decision.ruleId).toBe('environment-routing');
    });
  });

  // ─── Response contract ─────────────────────────────────────────────────────

  describe('response contract', () => {
    it('every decision always has a non-empty reason', () => {
      const service = new StaticRoutingPolicyService({ newPlatformGameCodes: ['MAPLE_STORY'] });
      const cases   = [
        makeContext({ gameCode: 'MAPLE_STORY' }),   // rule fires
        makeContext({ gameCode: 'OTHER_GAME' }),    // default
        makeContext(),                              // no signals
      ];
      for (const ctx of cases) {
        expect(service.route(ctx).reason.length).toBeGreaterThan(0);
      }
    });

    it('non-default decision has ruleId defined', () => {
      const service  = new StaticRoutingPolicyService({ newPlatformGameCodes: ['MAPLE_STORY'] });
      const decision = service.route(makeContext({ gameCode: 'MAPLE_STORY' }));
      expect(decision.isDefault).toBe(false);
      expect(decision.ruleId).toBeDefined();
    });

    it('default decision has ruleId undefined', () => {
      const service  = new StaticRoutingPolicyService({ newPlatformGameCodes: ['MAPLE_STORY'] });
      const decision = service.route(makeContext({ gameCode: 'OTHER_GAME' }));
      expect(decision.isDefault).toBe(true);
      expect(decision.ruleId).toBeUndefined();
    });

    it('route() is deterministic — same context always produces the same decision', () => {
      const service = new StaticRoutingPolicyService({ newPlatformGameCodes: ['MAPLE_STORY'] });
      const ctx     = makeContext({ gameCode: 'MAPLE_STORY', environment: 'production' });
      expect(service.route(ctx)).toEqual(service.route(ctx));
    });
  });
});
