import { MigrationRuleEngine }          from './MigrationRuleEngine';
import { MigrationTarget }              from './MigrationTarget.enum';
import { MigrationContext }              from './MigrationContext';
import { GameCodeMigrationRule }         from './rules/GameCodeMigrationRule';
import { ProductTypeMigrationRule }      from './rules/ProductTypeMigrationRule';
import { UserCohortMigrationRule }       from './rules/UserCohortMigrationRule';
import { FeatureFlagMigrationRule }      from './rules/FeatureFlagMigrationRule';
import { PercentageRolloutMigrationRule } from './rules/PercentageRolloutMigrationRule';

// ─── Helpers ────────────────────────────────────────────────────────────────

function ctx(overrides: Partial<MigrationContext> = {}): MigrationContext {
  return { correlationId: 'test', ...overrides };
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('MigrationRuleEngine', () => {
  // ─── Default fallback ─────────────────────────────────────────────────

  describe('default fallback', () => {
    it('returns LEGACY_PLATFORM when no rules match', () => {
      const engine = new MigrationRuleEngine([]);
      const decision = engine.evaluate(ctx());

      expect(decision.target).toBe(MigrationTarget.LEGACY_PLATFORM);
      expect(decision.isDefault).toBe(true);
      expect(decision.ruleId).toBeUndefined();
    });

    it('uses custom default target', () => {
      const engine = new MigrationRuleEngine([], MigrationTarget.NEW_PLATFORM);
      expect(engine.evaluate(ctx()).target).toBe(MigrationTarget.NEW_PLATFORM);
    });
  });

  // ─── GameCodeMigrationRule ────────────────────────────────────────────

  describe('GameCodeMigrationRule', () => {
    const engine = new MigrationRuleEngine([
      new GameCodeMigrationRule(new Set(['maplestory', 'lineage_m'])),
    ]);

    it('routes matching game to NEW_PLATFORM', () => {
      const d = engine.evaluate(ctx({ gameCode: 'maplestory' }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
      expect(d.ruleId).toBe('migration-game-code');
    });

    it('is case-insensitive', () => {
      const d = engine.evaluate(ctx({ gameCode: 'MapleStory' }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('skips non-matching game', () => {
      const d = engine.evaluate(ctx({ gameCode: 'unknown_game' }));
      expect(d.isDefault).toBe(true);
    });

    it('skips when gameCode absent', () => {
      const d = engine.evaluate(ctx());
      expect(d.isDefault).toBe(true);
    });
  });

  // ─── ProductTypeMigrationRule ─────────────────────────────────────────

  describe('ProductTypeMigrationRule', () => {
    const engine = new MigrationRuleEngine([
      new ProductTypeMigrationRule(new Set(['GAME_ITEM', 'GAME_CURRENCY'])),
    ]);

    it('routes matching product type', () => {
      const d = engine.evaluate(ctx({ productType: 'GAME_ITEM' }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('skips non-matching product type', () => {
      const d = engine.evaluate(ctx({ productType: 'VOUCHER' }));
      expect(d.isDefault).toBe(true);
    });
  });

  // ─── UserCohortMigrationRule ──────────────────────────────────────────

  describe('UserCohortMigrationRule', () => {
    const engine = new MigrationRuleEngine([
      new UserCohortMigrationRule(new Set(['beta_tester', 'power_seller'])),
    ]);

    it('routes matching cohort', () => {
      const d = engine.evaluate(ctx({ userCohort: 'beta_tester' }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('skips non-matching cohort', () => {
      const d = engine.evaluate(ctx({ userCohort: 'casual_user' }));
      expect(d.isDefault).toBe(true);
    });
  });

  // ─── FeatureFlagMigrationRule ─────────────────────────────────────────

  describe('FeatureFlagMigrationRule', () => {
    const engine = new MigrationRuleEngine([
      new FeatureFlagMigrationRule('MIGRATION_V2_ENABLED'),
    ]);

    it('routes when flag is active', () => {
      const d = engine.evaluate(ctx({ featureFlags: new Set(['MIGRATION_V2_ENABLED']) }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('skips when flag is not active', () => {
      const d = engine.evaluate(ctx({ featureFlags: new Set(['OTHER_FLAG']) }));
      expect(d.isDefault).toBe(true);
    });

    it('skips when no flags in context', () => {
      const d = engine.evaluate(ctx());
      expect(d.isDefault).toBe(true);
    });

    it('has dynamic ruleId based on flag name', () => {
      const rule = new FeatureFlagMigrationRule('MY_FLAG');
      expect(rule.ruleId).toBe('migration-flag-MY_FLAG');
    });
  });

  // ─── PercentageRolloutMigrationRule ───────────────────────────────────

  describe('PercentageRolloutMigrationRule', () => {
    it('routes seeds below percentage', () => {
      const engine = new MigrationRuleEngine([
        new PercentageRolloutMigrationRule(25),
      ]);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 0 })).target).toBe(MigrationTarget.NEW_PLATFORM);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 24 })).target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('skips seeds at or above percentage', () => {
      const engine = new MigrationRuleEngine([
        new PercentageRolloutMigrationRule(25),
      ]);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 25 })).isDefault).toBe(true);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 99 })).isDefault).toBe(true);
    });

    it('100% routes everyone', () => {
      const engine = new MigrationRuleEngine([
        new PercentageRolloutMigrationRule(100),
      ]);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 99 })).target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('0% routes nobody', () => {
      const engine = new MigrationRuleEngine([
        new PercentageRolloutMigrationRule(0),
      ]);
      expect(engine.evaluate(ctx({ rolloutPercentileSeed: 0 })).isDefault).toBe(true);
    });

    it('throws on invalid percentage', () => {
      expect(() => new PercentageRolloutMigrationRule(-1)).toThrow();
      expect(() => new PercentageRolloutMigrationRule(101)).toThrow();
    });

    it('skips when no seed in context', () => {
      const engine = new MigrationRuleEngine([new PercentageRolloutMigrationRule(50)]);
      expect(engine.evaluate(ctx()).isDefault).toBe(true);
    });
  });

  // ─── Rule priority (first match wins) ─────────────────────────────────

  describe('rule priority', () => {
    it('first matching rule wins', () => {
      const engine = new MigrationRuleEngine([
        new UserCohortMigrationRule(new Set(['beta_tester']), MigrationTarget.NEW_PLATFORM),
        new GameCodeMigrationRule(new Set(['maplestory']), MigrationTarget.DUAL_WRITE),
      ]);

      // Both rules would match — cohort rule is first.
      const d = engine.evaluate(ctx({ userCohort: 'beta_tester', gameCode: 'maplestory' }));
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
      expect(d.ruleId).toBe('migration-user-cohort');
    });

    it('second rule matches when first skips', () => {
      const engine = new MigrationRuleEngine([
        new UserCohortMigrationRule(new Set(['beta_tester'])),
        new GameCodeMigrationRule(new Set(['maplestory'])),
      ]);

      const d = engine.evaluate(ctx({ gameCode: 'maplestory' }));
      expect(d.ruleId).toBe('migration-game-code');
    });
  });

  // ─── DUAL_WRITE target ────────────────────────────────────────────────

  describe('DUAL_WRITE target', () => {
    it('supports DUAL_WRITE as a target', () => {
      const engine = new MigrationRuleEngine([
        new GameCodeMigrationRule(new Set(['maplestory']), MigrationTarget.DUAL_WRITE),
      ]);
      const d = engine.evaluate(ctx({ gameCode: 'maplestory' }));
      expect(d.target).toBe(MigrationTarget.DUAL_WRITE);
    });
  });

  // ─── rulesEvaluated count ─────────────────────────────────────────────

  describe('rulesEvaluated', () => {
    it('counts rules evaluated before match', () => {
      const engine = new MigrationRuleEngine([
        new UserCohortMigrationRule(new Set(['beta'])),     // skip
        new GameCodeMigrationRule(new Set(['maplestory'])), // match
        new PercentageRolloutMigrationRule(100),            // not reached
      ]);
      const d = engine.evaluate(ctx({ gameCode: 'maplestory' }));
      expect(d.rulesEvaluated).toBe(2);
    });

    it('counts all rules when none match', () => {
      const engine = new MigrationRuleEngine([
        new UserCohortMigrationRule(new Set(['beta'])),
        new GameCodeMigrationRule(new Set(['lineage_m'])),
      ]);
      const d = engine.evaluate(ctx({ gameCode: 'maplestory' }));
      expect(d.rulesEvaluated).toBe(2);
      expect(d.isDefault).toBe(true);
    });
  });

  // ─── Pure function ────────────────────────────────────────────────────

  describe('pure function', () => {
    it('returns identical results on repeated calls', () => {
      const engine = new MigrationRuleEngine([
        new GameCodeMigrationRule(new Set(['maplestory'])),
      ]);
      const c = ctx({ gameCode: 'maplestory' });
      const d1 = engine.evaluate(c);
      const d2 = engine.evaluate(c);
      expect(d1.target).toBe(d2.target);
      expect(d1.ruleId).toBe(d2.ruleId);
    });
  });
});
