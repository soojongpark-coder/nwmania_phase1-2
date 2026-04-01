import { OperationMigrationRouter }       from './OperationMigrationRouter';
import { MigrationRuleEngine }            from './MigrationRuleEngine';
import { MigrationTarget }                from './MigrationTarget.enum';
import { MigrationOperation }             from './MigrationOperation.enum';
import { MigrationContext }                from './MigrationContext';
import { GameCodeMigrationRule }           from './rules/GameCodeMigrationRule';
import { ProductTypeMigrationRule }        from './rules/ProductTypeMigrationRule';
import { UserCohortMigrationRule }         from './rules/UserCohortMigrationRule';
import { PercentageRolloutMigrationRule }  from './rules/PercentageRolloutMigrationRule';
import { FeatureFlagMigrationRule }        from './rules/FeatureFlagMigrationRule';

// ─── Helpers ────────────────────────────────────────────────────────────────

function ctx(overrides: Partial<MigrationContext> = {}): MigrationContext {
  return { correlationId: 'test', ...overrides };
}

const MAPLE_GAMES = new Set(['maplestory']);
const ACCOUNT_TYPES = new Set(['GAME_ACCOUNT']);
const BETA_COHORT = new Set(['beta_tester']);

// ─── Engine factories ───────────────────────────────────────────────────────

/** Listing creation: MapleStory items → new platform. */
function listingEngine(): MigrationRuleEngine {
  return new MigrationRuleEngine(
    [
      new GameCodeMigrationRule(MAPLE_GAMES, MigrationTarget.NEW_PLATFORM),
    ],
    MigrationTarget.LEGACY_PLATFORM,
  );
}

/** Trade initiation: beta testers + MapleStory → new platform. */
function tradeEngine(): MigrationRuleEngine {
  return new MigrationRuleEngine(
    [
      new UserCohortMigrationRule(BETA_COHORT, MigrationTarget.NEW_PLATFORM),
      new GameCodeMigrationRule(MAPLE_GAMES, MigrationTarget.NEW_PLATFORM),
    ],
    MigrationTarget.LEGACY_PLATFORM,
  );
}

/** Account trading: GAME_ACCOUNT + MapleStory → dual write. */
function accountEngine(): MigrationRuleEngine {
  return new MigrationRuleEngine(
    [
      new ProductTypeMigrationRule(ACCOUNT_TYPES, MigrationTarget.DUAL_WRITE),
    ],
    MigrationTarget.LEGACY_PLATFORM,
  );
}

/** Global fallback: everything to legacy. */
function fallbackEngine(): MigrationRuleEngine {
  return new MigrationRuleEngine([], MigrationTarget.LEGACY_PLATFORM);
}

function makeRouter(): OperationMigrationRouter {
  return new OperationMigrationRouter(
    [
      { operation: MigrationOperation.LISTING_CREATION, engine: listingEngine() },
      { operation: MigrationOperation.TRADE_INITIATION, engine: tradeEngine() },
      { operation: MigrationOperation.ACCOUNT_TRADING,  engine: accountEngine() },
    ],
    fallbackEngine(),
  );
}

// ─── Tests ──────────────────────────────────────────────────────────────────

describe('OperationMigrationRouter', () => {
  // ─── Listing creation routing ─────────────────────────────────────────

  describe('LISTING_CREATION', () => {
    it('routes MapleStory listings to NEW_PLATFORM', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
      expect(d.isNewPlatform).toBe(true);
      expect(d.isLegacy).toBe(false);
      expect(d.isFallback).toBe(false);
      expect(d.operation).toBe(MigrationOperation.LISTING_CREATION);
    });

    it('routes unknown games to LEGACY_PLATFORM (default)', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'unknown_game' }),
      );
      expect(d.target).toBe(MigrationTarget.LEGACY_PLATFORM);
      expect(d.isLegacy).toBe(true);
    });
  });

  // ─── Trade initiation routing ─────────────────────────────────────────

  describe('TRADE_INITIATION', () => {
    it('routes beta testers to NEW_PLATFORM', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ userCohort: 'beta_tester' }),
      );
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
      expect(d.ruleId).toBe('migration-user-cohort');
    });

    it('routes MapleStory trades to NEW_PLATFORM', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.target).toBe(MigrationTarget.NEW_PLATFORM);
    });

    it('cohort rule has priority over game code rule', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ userCohort: 'beta_tester', gameCode: 'maplestory' }),
      );
      expect(d.ruleId).toBe('migration-user-cohort');
    });

    it('non-matching context falls back to LEGACY', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'other_game' }),
      );
      expect(d.isLegacy).toBe(true);
    });
  });

  // ─── Account trading routing ──────────────────────────────────────────

  describe('ACCOUNT_TRADING', () => {
    it('routes GAME_ACCOUNT to DUAL_WRITE', () => {
      const d = makeRouter().route(
        MigrationOperation.ACCOUNT_TRADING,
        ctx({ productType: 'GAME_ACCOUNT' }),
      );
      expect(d.target).toBe(MigrationTarget.DUAL_WRITE);
      expect(d.isDualWrite).toBe(true);
    });

    it('non-account products fall to LEGACY', () => {
      const d = makeRouter().route(
        MigrationOperation.ACCOUNT_TRADING,
        ctx({ productType: 'GAME_ITEM' }),
      );
      expect(d.isLegacy).toBe(true);
    });
  });

  // ─── Fallback for unconfigured operations ─────────────────────────────

  describe('fallback for unconfigured operations', () => {
    it('uses global fallback when no engine is registered', () => {
      const d = makeRouter().route(
        MigrationOperation.PAYMENT_PROCESSING, // no engine registered
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.target).toBe(MigrationTarget.LEGACY_PLATFORM);
      expect(d.isFallback).toBe(true);
    });

    it('LISTING_SEARCH falls to global fallback', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_SEARCH,
        ctx(),
      );
      expect(d.isFallback).toBe(true);
      expect(d.isLegacy).toBe(true);
    });
  });

  // ─── Explanation ──────────────────────────────────────────────────────

  describe('explanation', () => {
    it('includes operation in summary', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.explanation.summary).toContain('LISTING_CREATION');
      expect(d.explanation.summary).toContain('NEW_PLATFORM');
    });

    it('identifies engine used as operation-specific', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.explanation.engineUsed).toBe('operation:TRADE_INITIATION');
      expect(d.explanation.source).toBe('RULE');
    });

    it('identifies engine used as global-fallback', () => {
      const d = makeRouter().route(
        MigrationOperation.PAYMENT_PROCESSING,
        ctx(),
      );
      expect(d.explanation.engineUsed).toBe('global-fallback');
      expect(d.explanation.source).toBe('FALLBACK');
    });

    it('source is DEFAULT when operation engine has no matching rule', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'unknown' }),
      );
      expect(d.explanation.source).toBe('DEFAULT');
    });

    it('includes context snapshot', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory', userId: 'usr_1', userCohort: 'beta_tester' }),
      );
      expect(d.explanation.contextSnapshot.gameCode).toBe('maplestory');
      expect(d.explanation.contextSnapshot.userId).toBe('usr_1');
      expect(d.explanation.contextSnapshot.userCohort).toBe('beta_tester');
    });

    it('includes rulesEvaluated count', () => {
      const d = makeRouter().route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.explanation.rulesEvaluated).toBeGreaterThanOrEqual(1);
    });

    it('includes matched rule description', () => {
      const d = makeRouter().route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(d.explanation.ruleDescription).toBeTruthy();
    });
  });

  // ─── operationConfigs ─────────────────────────────────────────────────

  describe('operationConfigs', () => {
    it('lists all configured operations', () => {
      const configs = makeRouter().operationConfigs;
      expect(configs).toHaveLength(3);
      const ops = configs.map((c) => c.operation);
      expect(ops).toContain(MigrationOperation.LISTING_CREATION);
      expect(ops).toContain(MigrationOperation.TRADE_INITIATION);
      expect(ops).toContain(MigrationOperation.ACCOUNT_TRADING);
    });

    it('includes rule count and default target per operation', () => {
      const configs = makeRouter().operationConfigs;
      const listing = configs.find((c) => c.operation === MigrationOperation.LISTING_CREATION)!;
      expect(listing.ruleCount).toBe(1);
      expect(listing.defaultTarget).toBe(MigrationTarget.LEGACY_PLATFORM);
    });
  });

  // ─── hasEngine ────────────────────────────────────────────────────────

  describe('hasEngine()', () => {
    it('returns true for configured operations', () => {
      const router = makeRouter();
      expect(router.hasEngine(MigrationOperation.LISTING_CREATION)).toBe(true);
      expect(router.hasEngine(MigrationOperation.TRADE_INITIATION)).toBe(true);
    });

    it('returns false for unconfigured operations', () => {
      expect(makeRouter().hasEngine(MigrationOperation.PAYMENT_PROCESSING)).toBe(false);
    });
  });

  // ─── Convenience flags ────────────────────────────────────────────────

  describe('convenience flags', () => {
    it('isNewPlatform/isLegacy/isDualWrite are mutually exclusive', () => {
      const d1 = makeRouter().route(MigrationOperation.LISTING_CREATION, ctx({ gameCode: 'maplestory' }));
      expect(d1.isNewPlatform).toBe(true);
      expect(d1.isLegacy).toBe(false);
      expect(d1.isDualWrite).toBe(false);

      const d2 = makeRouter().route(MigrationOperation.ACCOUNT_TRADING, ctx({ productType: 'GAME_ACCOUNT' }));
      expect(d2.isDualWrite).toBe(true);
      expect(d2.isNewPlatform).toBe(false);
      expect(d2.isLegacy).toBe(false);

      const d3 = makeRouter().route(MigrationOperation.LISTING_CREATION, ctx({ gameCode: 'unknown' }));
      expect(d3.isLegacy).toBe(true);
      expect(d3.isNewPlatform).toBe(false);
      expect(d3.isDualWrite).toBe(false);
    });
  });

  // ─── Real-world scenario ──────────────────────────────────────────────

  describe('real-world: gradual migration', () => {
    it('simulates Phase 3a (listings migrated, trades on legacy)', () => {
      const router = makeRouter();

      // MapleStory listing → new platform.
      const listing = router.route(
        MigrationOperation.LISTING_CREATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(listing.isNewPlatform).toBe(true);

      // Same game, trade initiation → new platform (beta tester).
      const tradeBeta = router.route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory', userCohort: 'beta_tester' }),
      );
      expect(tradeBeta.isNewPlatform).toBe(true);

      // Same game, trade initiation → new platform (via game code rule).
      const tradeRegular = router.route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'maplestory' }),
      );
      expect(tradeRegular.isNewPlatform).toBe(true);

      // Different game, trade → legacy.
      const tradeLegacy = router.route(
        MigrationOperation.TRADE_INITIATION,
        ctx({ gameCode: 'bdo' }),
      );
      expect(tradeLegacy.isLegacy).toBe(true);

      // Account trading → dual write.
      const account = router.route(
        MigrationOperation.ACCOUNT_TRADING,
        ctx({ productType: 'GAME_ACCOUNT' }),
      );
      expect(account.isDualWrite).toBe(true);

      // Payment → fallback to legacy.
      const payment = router.route(
        MigrationOperation.PAYMENT_PROCESSING,
        ctx(),
      );
      expect(payment.isLegacy).toBe(true);
      expect(payment.isFallback).toBe(true);
    });
  });
});
